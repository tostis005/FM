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
 // Exercise the same handler and SQL as the report. Never print rows or amounts.
 stage="sellOut";
 const {rows:online}=await pool.query("SELECT id FROM farmetrica.farmacias WHERE cliente_slug='ampedia' AND activo AND tipo_establecimiento='almacen' AND upper(btrim(codigo_origen))='ALMACEN'");
 context.warehouses=online;
 const fields=await pool.query(`SELECT table_schema,table_name,column_name FROM information_schema.columns
 WHERE table_schema IN ($1,'farmetrica') AND (column_name ~* 'marca|brand|linea_comercial|gama_comercial' OR table_name ~* 'marca|brand'
 OR (table_name IN ('articulos','productos','nomenclator_presentaciones') AND data_type IN ('json','jsonb')))
 ORDER BY 1,2,3 LIMIT 80`,[tenant.schema]);
 console.log("SO_BRAND_FIELDS",JSON.stringify(fields.rows.map(x=>x.table_name+"."+x.column_name)));
 for(const field of fields.rows.filter(x=>["articulos","productos","nomenclator_presentaciones"].includes(x.table_name))){
  const quote=k=>'"'+k.replaceAll('"','""')+'"';
  const source=quote(field.table_schema)+"."+quote(field.table_name);
  const col=quote(field.column_name);
  const direct=/marca|brand|linea_comercial|gama_comercial/i.test(field.column_name);
  const stats=await pool.query(direct?
   "SELECT count(DISTINCT nullif(trim("+col+"::text),'')) AS n FROM "+source:
   "SELECT DISTINCT k FROM (SELECT "+col+"::jsonb AS j FROM "+source+" WHERE "+col+" IS NOT NULL LIMIT 5000) t CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(j)='object' THEN j ELSE '{}'::jsonb END) k WHERE k ~* 'marca|brand|gama' LIMIT 15");
  console.log("SO_BRAND_SOURCE",field.table_name,field.column_name,JSON.stringify(stats.rows));
 }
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
  }catch{console.log("SO_LAB_ERROR",output.chosenLab?.http)}
 }
 const annual={...samplePeriod,parte:"resumen",desde:iso(new Date(Date.UTC(recent.getUTCFullYear(),recent.getUTCMonth()-11,1))),base:iso(new Date(Date.UTC(previous.getUTCFullYear(),previous.getUTCMonth()-11,1)))};
 stage="preview";
 const preview=await call("/api/analytics/ventas/sell-out",{...annual,parte:"cierres"});
 console.log("SO_CLOSED",output.preview.ms,preview.length);
 const coverage='"'+tenant.schema+'".fm_sellout_coverage_v1';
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
  if(ready){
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
finally{console.log("FM_GENERIC_PRODUCTION_CHECK",JSON.stringify(output));await pool.end()}
