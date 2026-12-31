// Diagnóstico de despliegue: sólo indicadores técnicos booleanos.
 // No publica códigos, nombres, ventas, importes, empleados ni recuentos.
import pg from "pg";
import {employeeCategorySQLForSchema,employeeCategoryCatalogSQL} from "./salesOverview.js";
if(!process.env.DATABASE_URL)throw Error("DATABASE_URL ausente");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:8000});
let db;
try{
 db=await pool.connect();
 await db.query("BEGIN READ ONLY");
 await db.query("SET LOCAL statement_timeout='45s'");
 const {rows}=await db.query(`WITH RECURSIVE nodes AS (
  SELECT DISTINCT upper(btrim(farmacia_codigo)) AS site,btrim(origen_id) AS id,btrim(categoria_padre_id) AS parent
  FROM ampedia.categorias WHERE btrim(entorno)='1' AND lower(btrim(activa)) IN ('1','true','t')
 ), tree AS (
  SELECT site,id FROM nodes WHERE parent='0'
  UNION SELECT n.site,n.id FROM nodes n JOIN tree t ON t.site=n.site AND t.id=n.parent
 ), assignments AS MATERIALIZED (
  SELECT upper(btrim(farmacia_codigo)) AS site,btrim(categoria_id) AS id,to_jsonb(a) AS info
  FROM ampedia.articulos_categorias a
 ), flags AS (
  SELECT EXISTS(SELECT 1 FROM tree) AS master,
   EXISTS(SELECT 1 FROM assignments) AS assignments,
   EXISTS(SELECT 1 FROM assignments a JOIN tree t USING(site,id)) AS descendant,
   EXISTS(SELECT 1 FROM assignments a WHERE a.id='0' AND EXISTS(
    SELECT 1 FROM tree t WHERE t.site=a.site AND t.id IN (a.info->>'valor',a.info->>'nivel_1',a.info->>'nivel_2',
    a.info->>'nivel_3',a.info->>'nivel_4',a.info->>'nivel_5',a.info->>'nivel_6',a.info->>'nivel_7',a.info->>'nivel_8'))) AS alternate_path
 )
 SELECT * FROM flags`);
 const flags=rows[0];
 const catalog=await db.query(employeeCategoryCatalogSQL("ampedia",{families:true}),[["ABA"]]);
 console.log("EMPLOYEE_EXCEL_COLUMNS",JSON.stringify({expected:7,matched:catalog.rows.length}));
 console.log("EMPLOYEE_CATEGORY_STRUCTURE",JSON.stringify(flags));
 const {rows:sites}=await db.query("SELECT DISTINCT upper(btrim(farmacia_codigo)) AS code FROM ampedia.categorias WHERE btrim(categoria_padre_id)='0' AND btrim(nivel)='1' AND btrim(entorno)='1' AND lower(btrim(activa)) IN ('1','true','t')");
 const codes=sites.map(r=>r.code);
 const target=codes.includes("ABA")?["ABA"]:codes.slice(0,1);
 if(codes.length){
  const {rows:period}=await db.query("SELECT (current_date-1)::text AS start,current_date::text AS finish");
  await db.query("SET LOCAL statement_timeout='65s'");
  const recentStart=Date.now();
  const {rows:status}=await db.query({text:`SELECT coalesce(bool_or(has_sales),false) AS has_sales,
   coalesce(bool_or(has_matches),false) AS has_matches,
   coalesce(bool_or(has_positive_amount),false) AS has_positive_amount,
   coalesce(bool_and(has_matches) FILTER(WHERE has_sales),false) AS all_sales_sites_linked,
   max(positive_groups) FILTER(WHERE code='ABA') AS target_positive_groups,
   coalesce(bool_or(has_medication),false) AS has_medication,coalesce(bool_or(has_parapharmacy),false) AS has_parapharmacy,
   coalesce(bool_and(amounts_reconcile),false) AS segment_sales_reconcile
   FROM (SELECT code,bool_or(kind='total') AS has_sales,bool_or(kind='category') AS has_matches,
    bool_or(kind='category' AND sales>0) AS has_positive_amount,
    count(DISTINCT family) FILTER(WHERE kind='category' AND sales>0) AS positive_groups,
    bool_or(kind='segment' AND family='MEDICACION' AND sales>0) AS has_medication,
    bool_or(kind='segment' AND family='PARAFARMACIA' AND sales>0) AS has_parapharmacy,
    abs(coalesce(sum(sales) FILTER(WHERE kind='total'),0)-coalesce(sum(sales) FILTER(WHERE kind='segment'),0))<0.02 AS amounts_reconcile
    FROM (${await employeeCategorySQLForSchema("ampedia",db)}) result GROUP BY code) sites`,
   values:[period[0].start,period[0].finish,target,"ampedia"],query_timeout:70000});
  console.log("EMPLOYEE_CATEGORY_RECENT",JSON.stringify({elapsed_ms:Date.now()-recentStart,scope:"one_pharmacy"}));
  Object.assign(flags,status[0]);
  const start=Date.now();
  const {rows:historical}=await db.query({text:`EXPLAIN (ANALYZE, FORMAT JSON) SELECT count(DISTINCT family) FILTER(WHERE code='ABA' AND kind='category' AND sales>0) AS positive_groups FROM (${await employeeCategorySQLForSchema("ampedia",db)}) result`,values:[new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth()-1,1)).toISOString().slice(0,10),new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),0)).toISOString().slice(0,10),target,"ampedia"],query_timeout:70000});
  const plan=historical[0]["QUERY PLAN"][0],nodes=[];
  const time=n=>Number(n["Actual Total Time"]||0)*Number(n["Actual Loops"]||0);
  function collect(n){
   const children=n.Plans||[];
   nodes.push({type:n["Node Type"],relation:n["Relation Name"],subplan:n["Subplan Name"],self_ms:Math.max(0,Math.round(time(n)-children.reduce((t,c)=>t+time(c),0)))});
   children.forEach(collect);
  }
  collect(plan.Plan);
  console.log("EMPLOYEE_CATEGORY_HISTORICAL",JSON.stringify({elapsed_ms:Date.now()-start,execution_ms:plan["Execution Time"],slowest:nodes.sort((a,b)=>b.self_ms-a.self_ms).slice(0,6)}));
 }
 console.log("EMPLOYEE_CATEGORY_LINKS",JSON.stringify(flags));
 const {rows:[exists]}=await db.query("SELECT to_regclass('ampedia.fm_employee_categories_months_v10') IS NOT NULL AS ready");
 if(exists.ready){
  const t=Date.now();
  await db.query("SELECT site,mon,last_day FROM ampedia.fm_employee_categories_months_v10 WHERE tenant='ampedia' AND mon>=to_char(current_date-interval '36 months','YYYY-MM')");
  console.log("EMPLOYEE_COVERAGE_READ",JSON.stringify({elapsed_ms:Date.now()-t}));
  const read=Date.now();
  await db.query("SELECT monthly FROM ampedia.fm_employee_categories_months_v10 WHERE tenant='ampedia' AND mon>=to_char(current_date-interval '12 months','YYYY-MM')");
  console.log("EMPLOYEE_CACHED_PAYLOAD_READ",JSON.stringify({elapsed_ms:Date.now()-read}));
 }
 await db.query("ROLLBACK");
}finally{if(db){await db.query("ROLLBACK").catch(()=>{});db.release()}await pool.end()}

