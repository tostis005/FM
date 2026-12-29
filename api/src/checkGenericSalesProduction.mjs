// Comprobación operativa de solo lectura. No publica importes, CN ni farmacia.
import pg from "pg";
import {setupGenericosOfertas} from "./genericosOfertas.js";
import {setupSalesLaboratories} from "./salesLaboratories.js";
import {simulateOpportunity} from "./genericOpportunityModel.js";
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2,connectionTimeoutMillis:5000,statement_timeout:30000,query_timeout:35000,options:"-c lock_timeout=3s"});
const routes=new Map(),app={get:(p,...h)=>routes.set(p,h.at(-1)),post:(p,...h)=>routes.set(p,h.at(-1)),put(){},patch(){},delete(){}};
let stage="context";
const output={};
try{
 const {rows:[tenant]}=await pool.query("SELECT esquema_datos AS schema FROM farmetrica.clientes WHERE slug='ampedia' AND activo");
 if(!tenant||!/^[a-z][a-z0-9_]{1,62}$/.test(tenant.schema))throw Error("Cliente no disponible");
 const {rows:sites}=await pool.query("SELECT id FROM farmetrica.farmacias WHERE cliente_slug='ampedia' AND activo AND tipo_establecimiento='farmacia'");
 const context={client:{slug:"ampedia",schema:tenant.schema},role:"gestor",modules:{genericos:true,ventas:true,compras:true},allowedPharmacyIds:sites.map(x=>Number(x.id))};
 setupGenericosOfertas(app,pool,{requireTenantModule:()=>[]});
 setupSalesLaboratories(app,pool,{requireTenantModule:()=>[]});
 const call=async(path,query={},body={})=>{
  const res={code:200,set(){return this},sendStatus(c){this.code=c;return this},status(c){this.code=c;return this},json(data){this.data=data;return this}};
  const start=Date.now();
  await routes.get(path)({context,query,body},res,e=>{throw e});
  output[stage]={http:res.code,ms:Date.now()-start};
  if(res.code!==200)throw Error("HTTP "+res.code);
  return res.data;
 };
 // El diagnóstico público solo comunica coincidencias, nunca cifras ni tickets.
 stage="salesBasis";
 const {rows:[control]}=await pool.query(`SELECT count(*)=25067 AS lines,
   sum(unidades)=25056 AS units,round(sum(neto_farmatic),2)=231079.01 AS original,
   count(importe_bruto)=count(*) AS gross_complete, count(importe_bruto)=count(*) AND round(sum(importe_bruto),2)=236524.59 AS source_gross,
   round(sum(descuentos),2)=5445.58 AS discounts,
   count(pvp_sin_descuento)=count(*) AND round(sum(pvp_sin_descuento),2)=349943.90 AS retail,
   count(pvp_con_descuento)=count(*) AND round(sum(pvp_con_descuento),2)=344498.32 AS discounted,
   round(sum(importe),2)=344498.32 AS general_view_uses_pvp
   FROM "${tenant.schema}".fm_ventas_analitica
   WHERE farmacia_codigo='ABA' AND fecha>=date '2026-01-01' AND fecha<date '2026-02-01'`);
 console.log("FM_PVP_CONTROL",JSON.stringify(control));
 stage="otherSalesPeriods";
 // Muestrear dos periodos acotados para respetar el límite del diagnóstico.
 const {rows:[other]}=await pool.query(`WITH checks AS (
  SELECT farmacia_codigo,date_trunc('month',fecha) AS month,
   bool_or(pvp_sin_descuento IS NULL) AS missing_price,
   bool_or(pvp_con_descuento IS NULL AND pvp_sin_descuento IS NOT NULL) AS missing_distribution,
   bool_or(importe_bruto IS NULL) AS missing_gross,
   bool_and(pvp_con_descuento=pvp_sin_descuento-descuentos) AS matches
  FROM "${tenant.schema}".fm_ventas_analitica
  WHERE farmacia_codigo<>'ABA' AND
   ((fecha>=date '2026-01-01' AND fecha<date '2026-01-08') OR
    (fecha>=date '2026-02-01' AND fecha<date '2026-02-08'))
  GROUP BY 1,2)
  SELECT count(DISTINCT farmacia_codigo)>1 AS multiple_sites,count(DISTINCT month)=2 AS both_months,
   bool_or(missing_price) AS missing_price,bool_or(missing_distribution) AS missing_distribution,
   bool_or(missing_gross) AS missing_gross,bool_and(matches IS TRUE) AS available_consistent FROM checks`);
 console.log("FM_PVP_PERIODS",JSON.stringify(other));
 stage="sellOutReference";
 const {rows:[site]}=await pool.query("SELECT id FROM farmetrica.farmacias WHERE cliente_slug='ampedia' AND codigo_origen='ABA' AND activo");
 if(site){
  const report=await call("/api/analytics/ventas/sell-out",{farmacias:String(site.id),desde:"2026-01-01",hasta:"2026-01-31",base:"2025-01-01",end:"2025-01-31",parte:"resumen"});
  const current=report.filter(r=>r.p===0&&r.mon);
  const equals=(key,cents)=>current.length>0&&current.every(r=>Number.isFinite(r[key]))&&Math.round(current.reduce((v,r)=>v+r[key],0)*100)===cents;
  console.log("FM_PVP_REPORT",JSON.stringify({retail:equals("gross",34994390),discounted:equals("net",34449832),original:equals("farmatic",23107901)}));
 }
 // Exercise the same handler and SQL as the report. Never print rows or amounts.
 stage="sellOut";
 const {rows:online}=await pool.query("SELECT id FROM farmetrica.farmacias WHERE cliente_slug='ampedia' AND activo AND tipo_establecimiento='almacen' AND upper(btrim(codigo_origen))='ALMACEN'");
 context.warehouses=online;
 stage="labPicker";
 const picker=await call("/api/analytics/ventas/laboratorios");
 console.log("SO_LAB_COUNT",picker.items.length);
 const chosen=picker.items.find(x=>/arkopharma|arkofarma/i.test(x.name))||picker.items[0];
 const iso=d=>d.toISOString().slice(0,10);
 const recent=new Date(Date.now()-86400000),previous=new Date(recent);
 previous.setUTCFullYear(previous.getUTCFullYear()-1);
 const samplePeriod={desde:iso(new Date(recent-26*86400000)),hasta:iso(recent),base:iso(new Date(previous-26*86400000)),end:iso(previous)};
 if(chosen){
  stage="chosenLab";
  try{
   const scoped=await call("/api/analytics/ventas/sell-out",{...samplePeriod,lab:chosen.key});
   console.log("SO_LAB_TEST",output.chosenLab.http,scoped.some(x=>x.mon),scoped.some(x=>x.brand&&x.brand!=="Sin marca"));
  }catch(e){console.log("SO_LAB_ERROR",output.chosenLab?.http);throw e}
 }
 const annual={...samplePeriod,parte:"resumen",desde:iso(new Date(Date.UTC(recent.getUTCFullYear(),recent.getUTCMonth()-11,1))),base:iso(new Date(Date.UTC(previous.getUTCFullYear(),previous.getUTCMonth()-11,1)))};
 stage="preview";
 const preview=await call("/api/analytics/ventas/sell-out",{...annual,parte:"cierres"});
 console.log("SO_CLOSED",output.preview.ms,preview.length);
 const coverage='"'+tenant.schema+'".fm_sellout_coverage_v3';
 const hasHistory=async()=>Boolean((await pool.query("SELECT to_regclass($1) IS NOT NULL ok",[coverage])).rows[0].ok);
 for(let i=0;i<8&&!await hasHistory();i++)await new Promise(resolve=>setTimeout(resolve,4000));
 const ready=await hasHistory()&&Boolean((await pool.query("SELECT 1 FROM "+coverage+" WHERE tenant=$1 AND built>now()-interval '36 hours'",[context.client.slug])).rowCount);
 console.log("SO_HISTORY_READY",ready);
 stage="annual";
 try{
  const yearRows=await call("/api/analytics/ventas/sell-out",annual);
  console.log("SO_YEAR",output.annual.ms,new Set(yearRows.filter(x=>x.p===0).map(x=>x.mon)).size);
  stage="repeat";
  await call("/api/analytics/ventas/sell-out",annual);
  console.log("SO_REPEAT",output.repeat.ms);
  if(ready&&process.env.FM_CHECK_ANNUAL_PRODUCTS==="1"){
   stage="annualProducts";
   const full=await call("/api/analytics/ventas/sell-out",{...annual,parte:"detalle"});
   const signature=r=>JSON.stringify(r.filter(x=>x.mon).map(x=>[x.p,x.site,x.mon,x.units,x.net,x.cost,x.gross]).sort());
   console.log("SO_YEAR_DETAIL",output.annualProducts.ms,signature(full)===signature(yearRows),full.some(x=>x.product));
  }
 }catch{console.log("SO_YEAR_ERROR",stage,output[stage]?.ms)}
 stage="sellOut";
 const report=await call("/api/analytics/ventas/sell-out",samplePeriod);
 const measured=report.filter(r=>r.mon&&r.p===0);
 const product=report.find(r=>r.product&&r.p===0);
 output.sellOut.hasSales=measured.some(r=>Number.isFinite(r.net)&&r.net!==0);
 output.sellOut.online=measured.some(r=>r.site==="ALMACEN");
 output.sellOut.previous=report.some(r=>r.mon&&r.p===1);
 output.sellOut.products=Boolean(product);
 console.log("FM_SELL_OUT_CHECK",JSON.stringify(output.sellOut));
 if(!output.sellOut.hasSales||!product)throw Error("Informe sin ventas");
 stage="summary";
 const summary=await call("/api/analytics/ventas/sell-out",{...samplePeriod,parte:"resumen"});
 const measures=rows=>JSON.stringify(rows.filter(r=>r.mon).map(r=>[r.p,r.site,r.mon,r.units,r.net,r.gross,r.cost]).sort());
 if(measures(summary)!==measures(report))throw Error("Importes distintos");
 console.log("SO_SUMMARY_MATCH",output.summary.ms);
 delete context.warehouses;
 setupSalesLaboratories(app,pool,{requireTenantModule:()=>[]});
 stage="molecules";
 const molecules=await call("/api/genericos/ofertas/moleculas");
 output.molecules.count=molecules.items.length;
 if(!molecules.items.length)throw Error("Nomenclátor vacío");
 stage="filters";
 const filters=await call("/api/genericos/ofertas/filtros",{molecula:molecules.items.find(x=>x==="PARACETAMOL")||molecules.items[0]});
 output.filters.groups=filters.items.length;
 if(!filters.items.length)throw Error("Nomenclátor vacío");
 stage="catalog";
 const catalog=await call("/api/genericos/ofertas/catalogo");
 output.catalog.groups=catalog.items.length;
 const groups=catalog.items.filter(x=>String(x.principle).toUpperCase().includes("PARACETAMOL")).slice(0,5);
 const dcpfs=(groups.length?groups:catalog.items.slice(0,5)).map(x=>String(x.dcpf));
 if(!dcpfs.length)throw Error("No hay presentaciones tarifadas");
 const {rows:[dates]}=await pool.query("SELECT (date_trunc('month',current_date)-interval '11 months')::date::text AS desde,current_date::text AS hasta");
 stage="sales";
 const result=await call("/api/genericos/ofertas/ventas",{}, {...dates,dcpfs,farmacias:context.allowedPharmacyIds,detail:true});
 output.sales.available=result.salesAvailable;
 output.sales.complete=result.items?.length===dcpfs.length;
 output.sales.validUnits=result.items?.every(x=>Number.isFinite(x.units)&&Array.isArray(x.pharmacies)&&Array.isArray(x.cns));
 output.sales.consistentDetail=result.items?.every(x=>Math.abs(x.units-x.cns.reduce((sum,c)=>sum+c.units,0))<0.000001);
 output.sales.hasPositiveUnits=result.items?.some(x=>Number(x.units)>0);
 if(!output.sales.available||!output.sales.complete||!output.sales.validUnits||!output.sales.consistentDetail)throw Error("Ventas incompletas o desglose incoherente");
 stage="opportunities";
 const opp=await call("/api/genericos/ofertas/oportunidades",{...dates,farmacias:context.allowedPharmacyIds.join(","),dcpf:dcpfs[0]});
 output.opportunities.available=opp.salesAvailable;
 if(!opp.salesAvailable)throw Error("Oportunidades sin ventas");
 // Contrast only one sold origin CN with the same destination and dates.
 // No customer prices or CNs are emitted in the job log.
 stage="reconciliation";
 const candidate=opp.items?.[0]?.sources?.find(x=>x.net!=null&&x.units>0);
 if(candidate){
  const {rows:[product]}=await pool.query("SELECT coalesce(nullif(laboratorio_comercializador,''),nullif(laboratorio_titular,''),laboratorio) AS laboratory FROM farmetrica.nomenclator_presentaciones WHERE cn=$1",[candidate.cn]);
  if(product?.laboratory){
   const report=await call("/api/analytics/ventas/laboratorios/analisis",{...dates,farmacias:context.allowedPharmacyIds.join(","),laboratorio:product.laboratory,articulos:candidate.cn,parte:"ahorro"});
   const row=report.products?.find(x=>String(x.cn)===String(candidate.cn)&&x.saving>0);
   if(row){
    const sources=opp.items[0].sources.filter(x=>String(x.cn)===String(row.cn));
    const expected=simulateOpportunity(sources,row.targetNet,100);
    output.reconciliation.comparable=true;
    output.reconciliation.matches=expected===row.saving;
    if(!output.reconciliation.matches)throw Error("El ahorro por CN no coincide");
   }else output.reconciliation.comparable=false;
  }else output.reconciliation={comparable:false};
 }else output.reconciliation={comparable:false};
 stage="wao";
 const {rows:warehouses}=await pool.query("SELECT id,nombre_informe_laboratorios AS name,activo FROM farmetrica.farmacias WHERE cliente_slug='ampedia' AND tipo_establecimiento='almacen' AND upper(btrim(codigo_origen)) IN ('ALMACEN','AMP')");
 const wao=warehouses.find(x=>x.activo&&x.name==="WAO");
 output.wao={configured:Boolean(wao),warehouseCount:warehouses.length};
 if(!wao)throw Error("WAO no configurado");
 context.warehouses=warehouses.map(w=>({id:String(w.id),active:w.activo}));
 const {rows:[sample]}=await pool.query("SELECT coalesce(nullif(n.laboratorio_comercializador,''),nullif(n.laboratorio_titular,''),n.laboratorio) AS laboratory FROM "+'"'+tenant.schema+'"'+".articulos a JOIN farmetrica.nomenclator_presentaciones n ON n.cn=btrim(a.codigo_nacional::text) WHERE upper(btrim(a.farmacia_codigo)) IN ('ALMACEN','AMP') AND n.generico=true AND coalesce(nullif(n.laboratorio_comercializador,''),nullif(n.laboratorio_titular,''),n.laboratorio) IS NOT NULL LIMIT 1");
 if(sample?.laboratory){
  const data=await call("/api/analytics/ventas/laboratorios/analisis",{...dates,farmacias:String(wao.id),laboratorio:sample.laboratory,parte:"ventas"});
  output.wao={configured:true,salesAvailable:data.salesAvailable,siteBreakdown:Array.isArray(data.siteSales),ms:output.wao.ms};
  if(!data.salesAvailable||!Array.isArray(data.siteSales))throw Error("No se pudo consultar WAO");
 }
 output.ok=true;
}catch(e){output.ok=false;output.stage=stage;output.code=e.code||e.name;process.exitCode=1}
finally{
 console.log("FM_GENERIC_PRODUCTION_CHECK",JSON.stringify(output));
 // Una consulta secundaria que excedió el límite puede seguir reteniendo
 // un cliente. No dejar el CLI de solo lectura esperando indefinidamente.
 const deadline=setTimeout(()=>{console.warn("FM_CHECK_POOL_DRAIN_TIMEOUT");process.exit(process.exitCode||0)},10000);
 deadline.unref();
 await pool.end();
 clearTimeout(deadline);
}

// This CLI has finished its checks and closed the pool. Ignore pending cache timers.
process.exit(process.exitCode||0);
