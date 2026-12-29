// Regenerar una vez después de 081. Reanudable con las claves de cierre habituales.
import pg from "pg";
import {createDashboardConsolidationService} from "./dashboardConsolidationService.js";
import {createSalesPanoramaCache} from "./salesPanorama.js";
import {createSalesCache} from "./salesCache.js";
import {startSellOutHistory} from "./salesLaboratories.js";
if(!process.env.DATABASE_URL)throw Error("Falta DATABASE_URL");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2});
const dashboard=createDashboardConsolidationService(pool);
const panorama=createSalesPanoramaCache(pool);
const sales=createSalesCache(pool,{autoRun:false});
try{
 const {rows:[state]}=await pool.query("SELECT to_regnamespace('fm_cierres_antes_pvp') IS NOT NULL ready");
 if(!state.ready)throw Error("Falta activar 081");
 const scopes=await dashboard.sourceScopes();
 for(const scope of scopes){
  const {slug,schema,farms}=scope;
  if(!/^[a-z][a-z0-9_]{1,62}$/.test(schema))throw Error("Esquema no válido");
  const {rows:months}=await pool.query(`WITH bounds AS (
   SELECT date_trunc('year',min(fecha)) start_date,
     (now() AT TIME ZONE 'Europe/Madrid')::date today FROM "${schema}".fm_ventas_cabeceras)
   SELECT d::date::text AS month,d<date_trunc('month',today) closed,
    (least(today,(d+interval '1 month')::date)-d::date) days
   FROM bounds CROSS JOIN LATERAL generate_series(start_date,today::timestamp,interval '1 month') d
   ORDER BY d DESC`);
  for(const {month,closed,days} of months){
   const batch={...scope,month};
   if(days)await dashboard.refreshDays(batch);
   if(closed){
    await dashboard.refreshMonth(batch);
    for(const {id,code} of farms){
     if(!await panorama.refreshMonth({slug,schema,id,code,month}))throw Error("Fallo de panorama "+slug+" "+month);
    }
   }
   const {rows:[counts]}=await pool.query(`SELECT
    (SELECT count(*) FROM farmetrica.dashboard_consolidados_diarios WHERE cliente_slug=$1 AND fuente='ventas'
      AND dia>=$2::date AND dia<$2::date+$3::int AND farmacia_id=ANY($4::int[])) daily,
    (SELECT count(*) FROM farmetrica.dashboard_consolidados_mensuales WHERE cliente_slug=$1 AND fuente='ventas'
      AND mes=$2::date AND farmacia_id=ANY($4::int[])) monthly`,[slug,month,days,farms.map(f=>f.id)]);
   if(+counts.daily!==days*farms.length||closed&&+counts.monthly!==farms.length)throw Error("Cierre incompleto "+slug+" "+month);
   console.info("PVP",slug,month);
  }
  for(const year of new Set(months.filter(m=>m.closed&&m.month.endsWith("-12-01")).map(m=>Number(m.month.slice(0,4))))){
   await dashboard.refreshYear({...scope,year});
   const {rows:[check]}=await pool.query("SELECT count(*) n FROM farmetrica.dashboard_consolidados_anuales WHERE cliente_slug=$1 AND anio=$2 AND fuente='ventas' AND farmacia_id=ANY($3::int[])",[slug,year,farms.map(f=>f.id)]);
   if(+check.n!==farms.length)throw Error("Año incompleto "+slug+" "+year);
  }
  const {rows:[client]}=await pool.query("SELECT analisis_abcd_meses months FROM farmetrica.clientes WHERE slug=$1",[slug]);
  for(const {id,code} of farms)if(!await sales.refreshOne({slug,schema,pharmacyId:id,code,months:client.months},true)){
   console.warn("Revisar ABCD",slug,id);
   process.exitCode=1;
  }
 }
 await startSellOutHistory(pool,async()=>scopes,{once:true});
}finally{await pool.end()}
