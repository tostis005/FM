// Controles con los mismos manejadores HTTP. No registrar importes ni ventas individuales.
import pg from "pg";
import {setupDashboardConsolidations} from "./dashboardConsolidationService.js";
import {setupSalesLaboratories} from "./salesLaboratories.js";
import {pharmacyDataCodeSQL} from "./pharmacyCodes.js";
import {madridDay} from "./dashboardConsolidations.js";
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3,statement_timeout:30000,query_timeout:35000,connectionTimeoutMillis:5000});
const handlers=new Map();
const app={locals:{dashboardPvp:true},get:(path,...args)=>handlers.set(path,args.at(-1))};
const guard=()=>[];
setupDashboardConsolidations(app,pool,{requireTenant:guard});
setupSalesLaboratories(app,pool,{requireTenantModule:guard});
const slug="ampedia";
let stage="context";
try{
 const {rows:[client]}=await pool.query("SELECT slug,esquema_datos AS schema FROM farmetrica.clientes WHERE slug=$1 AND activo",[slug]);
 const {rows:pharmacies}=await pool.query(`SELECT id,${pharmacyDataCodeSQL("f")} AS "databaseCode" FROM farmetrica.farmacias f
  WHERE cliente_slug=$1 AND activo AND tipo_establecimiento='farmacia'`,[slug]);
 const context={client,role:"gestor",pharmacies,modules:{dashboard:true,ventas:true,compras:true},allowedPharmacyIds:pharmacies.map(f=>Number(f.id))};
 const call=async(path,query)=>{
  const res={code:200,set(){return this},status(c){this.code=c;return this},json(data){this.data=data;return this}};
  const start=Date.now();
  await handlers.get("/api/analytics/"+path)({context,query},res,e=>{throw e});
  if(res.code!==200)throw Error("HTTP "+res.code);
  return {data:res.data,ms:Date.now()-start};
 };
 const dashboard=q=>call("dashboard/consolidados",q);
 const sell=q=>call("ventas/sell-out",{...q,parte:"resumen"});
 const ref={desde:"2026-01-01",hasta:"2026-01-31",farmacias:String(pharmacies.find(f=>f.databaseCode==="ABA").id)};
 stage="reference";
 const {data:aba,ms}=await dashboard({...ref,refrescar:"1",granularidad:"day"});
 const {data:report}=await sell({...ref,base:"2025-01-01",end:"2025-01-31"});
 const row=report.find(r=>r.p===0&&r.mon==="2026-01");
 const checks={dashboard:aba.sales.kpis.ventas===344498.32,gross:row?.gross===349943.9,
  net:row?.net===344498.32,units:row?.units===25056,original:row?.farmatic===231079.01};
 console.log("FM_RETAIL_ABA",JSON.stringify({...checks,ms}));
 if(!Object.values(checks).every(Boolean))process.exitCode=1;
 stage="home";
 const today=madridDay(),start=new Date(today.slice(0,7)+"-01");
 start.setUTCMonth(start.getUTCMonth()-5);
 const scope={desde:start.toISOString().slice(0,10),hasta:today};
 for(let i=0;i<2;i++){
  const {data,ms}=await dashboard(scope);
  const sites=data.sales.sites||[];
  const match=sites.length>0&&["ventas","compras","unidades"].every(key=>{
   const total=(key==="compras"?data.purchases:data.sales).kpis[key];
   return total!=null&&sites.every(r=>r[key]!=null)&&Math.abs(sites.reduce((s,r)=>s+r[key],0)-total)<0.01*sites.length;
  });
  console.log("FM_HOME_SITES",JSON.stringify({match,sites:sites.length}));
  if(!match)process.exitCode=1;
  console.log("FM_RETAIL_HOME",JSON.stringify({ms,cached:data.cachedSalesDays,complete:data.sales.hasAmounts,hasMargin:data.sales.kpis.margen!=null,hasUnits:data.sales.kpis.unidades!=null,hasPurchases:data.purchases.kpis.compras!=null,months:data.sales.monthly.length}));
 }
 stage="months";
 const {data:sample,ms:elapsed}=await sell({desde:"2026-01-01",hasta:"2026-01-31",base:"2026-02-01",end:"2026-02-28"});
 const cells=sample.filter(r=>r.mon);
 const {data:other}=await dashboard({desde:"2026-01-01",hasta:"2026-02-28"});
 const allMatch=other.sales.monthly.every(m=>{
  const rows=cells.filter(r=>r.mon===m.month);
  return rows.length>0&&m.ventas!=null&&rows.every(r=>r.net!=null)&&
   Math.abs(m.ventas-rows.reduce((n,r)=>n+r.net,0))<0.0051;
 });
 console.log("FM_RETAIL_MONTHS",JSON.stringify({ms:elapsed,cells:cells.length,
  missingNet:cells.filter(r=>r.net==null).length,missingGross:cells.filter(r=>r.gross==null).length,allMatch}));
 if(!allMatch||cells.some(r=>r.net==null||r.gross==null))process.exitCode=1;
 stage="products";
 start.setUTCMonth(start.getUTCMonth()-6);
 const desde=start.toISOString().slice(0,10);
 const prior=day=>String(Number(day.slice(0,4))-1)+day.slice(4).replace("-02-29","-02-28");
 const query={desde,hasta:today,base:prior(desde),end:prior(today)};
 const list=parte=>call("ventas/sell-out",{...query,parte});
 const {rows:[meta]}=await pool.query("SELECT to_regclass($1) IS NOT NULL ok",[client.schema+".fm_sellout_catalog_status_v1"]);
 const catalog=meta.ok&&(await pool.query(`SELECT 1 FROM "${client.schema}".fm_sellout_catalog_status_v1 WHERE tenant=$1 AND built>now()-interval '75 minutes'`,[slug])).rowCount>0;
 const fast=await list("productos"),repeat=await list("productos");
 const products=rows=>new Map(rows.filter(r=>r.product&&r.p===0).map(r=>[r.product,r]));
 const items=products(fast.data);
 const compact=await call("ventas/sell-out",{...query,parte:"productos",compacto:"1"});
 const reduction=Math.round(100*(1-Buffer.byteLength(JSON.stringify(compact.data))/Buffer.byteLength(JSON.stringify(fast.data))));
 if(products(compact.data).size!==items.size)process.exitCode=1;
 let legacy,match=null;
 try{legacy=await call("ventas/sell-out",{...query,parte:"detalle",refrescar:"1"})}catch{console.warn("FM_PRODUCTS legacy unavailable")}
 if(legacy){
  const old=products(legacy.data);
  match=items.size===old.size&&[...items].every(([key,r])=>old.has(key)&&
   ["units","gross","net","cost","farmatic"].every(k=>r[k]===old.get(key)[k]||
    (r[k]!=null&&old.get(key)[k]!=null&&Math.abs(r[k]-old.get(key)[k])<0.0001)));
 }
 console.log("FM_PRODUCTS",JSON.stringify({catalog,reduction,ms:fast.ms,repeat:repeat.ms,previous:legacy?.ms,match,hasProducts:items.size>0}));
 if(!items.size||match===false)process.exitCode=1;
}catch(error){console.error("FM_RETAIL_CHECK",stage,error.code||error.name);process.exitCode=1}
finally{await pool.end()}
