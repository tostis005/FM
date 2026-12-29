import {createRetailDashboard} from "./dashboardPvp.js";
import pg from "pg";
import {buildDashboardMonthSQL,compatibleConsolidatedRange,
 summarizeConsolidations,madridDay} from "./dashboardConsolidations.js";
import {pharmacyDataCodeSQL} from "./pharmacyCodes.js";
import {resolveDemoSourceScope} from "./demoDataScope.js";
import {createDashboardDailyService} from "./dashboardDailyService.js";
import {createDashboardAnnualService,splitConsolidatedYears} from "./dashboardAnnualService.js";
import {createSalesMonthlyReader} from "./salesCachedMonthly.js";

const IDENT=/^[a-z][a-z0-9_]{1,62}$/;
const DEFAULT_NOW=()=>new Date();
const prevMonth=iso=>{
 const d=new Date(iso.slice(0,7)+"-01T00:00:00Z");
 d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,10);
};
const nextMonth=iso=>{
 const d=new Date(iso.slice(0,7)+"-01T00:00:00Z");
 d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,10);
};
const dayAfter=iso=>new Date(Date.parse(iso+"T00:00:00Z")+86400000).toISOString().slice(0,10);

export function createDashboardConsolidationService(pool,{now=DEFAULT_NOW,logger=console}={}){
 const localToday=()=>madridDay(now()),running=new Set();
 // Producción: PostgreSQL fija el cierre con su propio reloj y la zona
 // Europe/Madrid; el reloj del navegador/VPS no determina meses cerrados.
 const dbClock=async()=>{
  if(now!==DEFAULT_NOW)return {today:localToday(),hour:Number(new Intl.DateTimeFormat("en-GB",{
   timeZone:"Europe/Madrid",hour:"2-digit",hourCycle:"h23"}).format(now()))};
  const {rows}=await pool.query("SELECT to_char(c.t AT TIME ZONE 'Europe/Madrid','YYYY-MM-DD') AS today,"+
   " extract(hour FROM c.t AT TIME ZONE 'Europe/Madrid')::int AS hour"+
   " FROM (SELECT clock_timestamp() AS t) c");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(rows[0]?.today||"")))throw Error("Reloj PostgreSQL inválido");
  return {today:rows[0].today,hour:Number(rows[0].hour)};
 };
 const monthParams=(farms,month)=>[JSON.stringify(farms),month,nextMonth(month),month];
 async function sourceScopes(){
  const {rows}=await pool.query(
   "SELECT c.slug,c.esquema_datos AS schema,"+
   " json_agg(json_build_object('id',f.id,'code',"+pharmacyDataCodeSQL("f")+
   ") ORDER BY f.id) AS farms"+
   " FROM farmetrica.clientes c JOIN farmetrica.farmacias f ON f.cliente_slug=c.slug"+
   " WHERE c.activo AND c.demo_origen_slug IS NULL"+
   " GROUP BY c.slug,c.esquema_datos ORDER BY c.slug");
  return rows.filter(r=>IDENT.test(r.slug)&&IDENT.test(r.schema)&&r.farms?.length);
 }
 async function refreshMonth({slug,schema,farms,month},force=false){
  if(!IDENT.test(slug)||!IDENT.test(schema)||!Array.isArray(farms)||!farms.length||
   !/^\d{4}-\d{2}-01$/.test(month))return false;
  if(month>=(await dbClock()).today.slice(0,7)+"-01")return false;
  const key=slug+"|"+month;
  if(running.has(key))return false;
  running.add(key);
  let conn;
  try{
   conn=await pool.connect();
   await conn.query("BEGIN");
   await conn.query("SET LOCAL statement_timeout='85000ms'");
   await conn.query("SET LOCAL lock_timeout='5000ms'");
   await conn.query("SET LOCAL max_parallel_workers_per_gather=0");
   await conn.query("SET LOCAL work_mem='8MB'");
   const {rows:lock}=await conn.query(
    "SELECT pg_try_advisory_xact_lock(hashtext($1),$2::int) AS ok",
    ["fm-dashboard-"+slug,Number(month.slice(0,4)+month.slice(5,7))]);
   if(!lock[0]?.ok){await conn.query("ROLLBACK");return false}
   {
    const {rows:exists}=await conn.query(
     "SELECT count(*)::int AS n FROM farmetrica.dashboard_consolidados_mensuales"+
     " WHERE cliente_slug=$1 AND mes=$2::date AND farmacia_id=ANY($3::int[])",
     [slug,month,farms.map(p=>Number(p.id))]);
    if(Number(exists[0]?.n)===2*farms.length){await conn.query("COMMIT");return false}
   }
   for(const source of ["ventas","compras"]){
    const q=buildDashboardMonthSQL(schema,source);
    await conn.query(
     "INSERT INTO farmetrica.dashboard_consolidados_mensuales"+
     " (cliente_slug,farmacia_id,mes,fuente,importe,unidades,filas,filas_importe,"+
     " filas_unidades,filas_producto,documentos,filas_coste,ventas_con_coste,margen_coste,actualizado_en)"+
     " SELECT $5::text,x.farmacia_id,x.mes,x.fuente,x.importe,x.unidades,x.filas,"+
     " x.filas_importe,x.filas_unidades,x.filas_producto,x.documentos,x.filas_coste,"+
     " x.ventas_con_coste,x.margen_coste,now() FROM ("+q+") x"+
     " ON CONFLICT (cliente_slug,farmacia_id,mes,fuente) DO NOTHING",
     [...monthParams(farms,month),slug]);
   }
   await conn.query("COMMIT");
   return true;
  }catch(e){
   if(conn)await conn.query("ROLLBACK").catch(()=>{});
   logger.error?.("FM_DASHBOARD_CONSOLIDACION",slug,month,e.code||e.name);
   return false;
  }finally{conn?.release();running.delete(key)}
 }
 async function backfill({months=40,maxMs=540000,onMonth}={}){
  const started=Date.now(),status={processed:0,newMonths:0,alreadyReady:0,failures:0};
  const latest=prevMonth((await dbClock()).today);
  for(const scope of await sourceScopes()){
   let month=latest;
   for(let i=0;i<months&&Date.now()-started<maxMs;i++,month=prevMonth(month)){
    const newMonth=await refreshMonth({...scope,month});
    const {rows}=await pool.query(
     "SELECT count(*)::int AS n FROM farmetrica.dashboard_consolidados_mensuales"+
     " WHERE cliente_slug=$1 AND mes=$2::date",[scope.slug,month]);
    const complete=Number(rows[0]?.n)===2*scope.farms.length;
    status.processed++;
    if(!complete){status.failures++;onMonth?.({month,complete:false});break}
    if(newMonth)status.newMonths++;else status.alreadyReady++;
    onMonth?.({month,complete:true,created:newMonth});
   }
  }
  return {...status,elapsedMs:Date.now()-started};
 }
 const daily=createDashboardDailyService(pool,{sourceScopes,now,logger,dbClock});
 const annual=createDashboardAnnualService(pool,{dbClock,logger});
 // Trabajos ligeros de finalización iniciados por lecturas, fuera del
 // tiempo de respuesta HTTP. Una cola por proceso impide escaneos simultáneos.
 const scheduled=new Set();
 let queue=Promise.resolve();
 const enqueue=(key,job)=>{
  if(scheduled.has(key))return;
  scheduled.add(key);
  queue=queue.then(job).catch(e=>logger.error?.("FM_DASHBOARD_CIERRE",key,e.code||e.name))
   .finally(()=>scheduled.delete(key));
 };
 const scheduleMonth=(scope,month)=>enqueue("m:"+scope.slug+":"+month,()=>refreshMonth({...scope,month}));
 const readSales=createSalesMonthlyReader(pool,{dbClock,scheduleMonth});
 const scheduleYear=(scope,year)=>enqueue("y:"+scope.slug+":"+year,()=>annual.refreshYear({...scope,year}));

 let lastNight="";
 async function runNightly(){
  const {today:local,hour}=await dbClock();
  if(hour!==3||lastNight===local)return;
  lastNight=local;
  try{
   for(const scope of await sourceScopes()){
    const previous=prevMonth(local);
    // El cierre es irreversible: generar ausentes, nunca recalcular
    // consolidados existentes aunque lleguen más documentos o devoluciones.
    await refreshMonth({...scope,month:previous});
    await refreshMonth({...scope,month:prevMonth(previous)});
    await daily.refreshDays({...scope,month:local.slice(0,7)+"-01"},true);
    await daily.refreshDays({...scope,month:previous});
    // A 1 de enero, generar el ejercicio anterior solo desde 12 meses
    // ya fijados. Nunca modificar un ejercicio existente.
    if(local.slice(5,7)==="01")await annual.refreshYear({
     slug:scope.slug,farms:scope.farms,year:Number(local.slice(0,4))-1});
   }
   // Si el servidor estuvo apagado, completar los huecos sin otro escaneo masivo.
   await backfill({months:48,maxMs:210000});
  }catch(e){logger.error?.("FM_DASHBOARD_NOCTURNO",e.code||e.name)}
 }
 function start(){
  const timer=setInterval(()=>{void runNightly()},15*60*1000);
  timer.unref?.();void runNightly();
 }
 async function read({slug,schema,ids,farms,from,to,granularity="month"}){
  if(!IDENT.test(slug)||!IDENT.test(schema)||!ids.length)return {available:false,reason:"scope"};
  if(granularity==="day")return daily.readDays({slug,schema,ids,farms,from,to});
  const range=compatibleConsolidatedRange(from,to,(await dbClock()).today);
  if(!range)return {available:false,reason:"range"};
  const rows=[];
  if(range.months.length){
   const split=splitConsolidatedYears(range.months);
   // Un año completo se lee del snapshot anual. Si faltara para alguna
   // farmacia o fuente, se recurre a sus meses; nunca a datos inventados.
   const cachedYears=await annual.readYears({slug,ids,years:split.years});
   rows.push(...cachedYears.rows);
   const fallbackMonths=range.months.filter(m=>!cachedYears.matchedYears.includes(Number(m.slice(0,4))));
   if(fallbackMonths.length){
    const result=await pool.query(
     "SELECT farmacia_id,mes,fuente,importe,unidades,filas,filas_importe,"+
     " filas_unidades,filas_producto,documentos,filas_coste,ventas_con_coste,margen_coste"+
     " FROM farmetrica.dashboard_consolidados_mensuales"+
     " WHERE cliente_slug=$1 AND farmacia_id=ANY($2::int[])"+
     " AND mes=ANY($3::date[])",
     [slug,ids,fallbackMonths]);
    const expected=fallbackMonths.length*ids.length*2;
    if(result.rows.length!==expected){
     const present=new Set(result.rows.map(row=>String(row.farmacia_id)+"|"+
      String(row.mes instanceof Date?row.mes.toISOString().slice(0,10):row.mes).slice(0,10)+"|"+row.fuente));
     // Encolamos solo meses realmente ausentes, nunca sobrescribimos.
     for(const month of [...fallbackMonths].reverse()){
      if(farms.some(f=>["ventas","compras"].some(source=>
       !present.has(String(f.id)+"|"+month+"|"+source))))
       scheduleMonth({slug,schema,farms},month);
     }
     return {available:false,reason:"pending",readyRows:result.rows.length+cachedYears.rows.length,
      expectedRows:range.months.length*ids.length*2};
    }
    rows.push(...result.rows);
   }
   // Guardar cada anual faltante para no repetir 12 lecturas mensuales.
   for(const year of split.years)
    if(!cachedYears.matchedYears.includes(year))
     scheduleYear({slug,farms},year);
  }
  if(range.liveRanges.length){
   // Los fragmentos parciales se calculan sobre la fuente original una sola vez.
   // El mes actual nunca se conserva como consolidado definitivo.
   let conn;
   try{
    conn=await pool.connect();
    await conn.query("BEGIN READ ONLY");
    await conn.query("SET LOCAL statement_timeout='45000ms'");
    await conn.query("SET LOCAL max_parallel_workers_per_gather=0");
    await conn.query("SET LOCAL work_mem='8MB'");
    for(const segment of range.liveRanges){
     for(const source of ["ventas","compras"]){
      const result=await conn.query(buildDashboardMonthSQL(schema,source),[
       JSON.stringify(farms),segment.from,dayAfter(segment.to),segment.month]);
      rows.push(...result.rows);
     }
    }
    await conn.query("ROLLBACK");
   }catch(e){if(conn)await conn.query("ROLLBACK").catch(()=>{});throw e}
   finally{conn?.release()}
  }
  return {available:true,cachedMonths:range.months.length,
   liveRanges:range.liveRanges.length,liveCurrentMonth:range.active,
   ...summarizeConsolidations(rows,from,to)};
 }
 return {read,readSales,refreshMonth,refreshYear:annual.refreshYear,backfill,
  backfillDays:daily.backfillDays,refreshDays:daily.refreshDays,
  runNightly,start,sourceScopes};
}
export function setupDashboardConsolidations(app,pool,{requireTenant}){
 const service=createDashboardConsolidationService(pool);
 service.readRetail=createRetailDashboard(pool);
 app.get("/api/analytics/dashboard/consolidados",...requireTenant(),async(req,res,next)=>{
  const context=req.context;
  if(context.role!=="superadministrador"&&!context.modules?.dashboard)
   return res.status(403).json({error:"Inicio no habilitado"});
  const from=String(req.query.desde||""),to=String(req.query.hasta||""),
   raw=String(req.query.farmacias||""),granularity=String(req.query.granularidad||"month");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||
   from>to||raw.length>1000||!["month","day"].includes(granularity)||
   (raw&&raw.split(",").some(x=>!/^[1-9]\d{0,8}$/.test(x))))
   return res.status(400).json({error:"Filtros incorrectos"});
  const allowed=new Set(context.allowedPharmacyIds.map(Number));
  const ids=raw?raw.split(",").map(Number):[...allowed];
  if(ids.some(id=>!allowed.has(id)))
   return res.status(403).json({error:"Farmacia no autorizada"});
  const unique=[...new Set(ids)];
  if(!unique.length)return res.json({available:true,...summarizeConsolidations([],from,to)});
  try{
   // En demos, los cierres del ERP original son la única fuente histórica.
   // No leer cierres demo anteriores generados sobre tablas vacías o pendientes.
   const origin=await resolveDemoSourceScope(pool,context,unique);
   const codeById=new Map((context.pharmacies||[]).map(f=>[
    Number(f.id),String(f.databaseCode||f.sourceCode||"").trim().toUpperCase()]));
   const farms=origin?.farms||unique.map(id=>({id,code:codeById.get(id)}));
   if(farms.some(f=>!f.code))return res.status(503).json({error:"Falta código ERP de farmacia"});
   const read=app.locals?.dashboardPvp?service.readRetail:service.read;
   const comparison=req.query.soloVentas==="1"&&Boolean(app.locals?.dashboardPvp);
   const data=await read({bySite:Boolean(app.locals?.dashboardPvp&&!origin),refresh:req.query.refrescar==="1",slug:origin?.slug||context.client.slug,
    schema:origin?.schema||context.client.schema,
    ids:origin?.ids||unique,farms,from,to,granularity},comparison);
   res.json(comparison?{available:data.available,sales:data.sales}:data);
  }catch(e){next(e)}
 });
 return service;
}
