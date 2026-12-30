// Diagnóstico de despliegue: sólo indicadores técnicos booleanos.
 // No publica códigos, nombres, ventas, importes, empleados ni recuentos.
import pg from "pg";
import {employeeCategorySQLForSchema} from "./salesOverview.js";
if(!process.env.DATABASE_URL)throw Error("DATABASE_URL ausente");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:8000});
let db;
try{
 db=await pool.connect();
 await db.query("BEGIN READ ONLY");
 await db.query("SET LOCAL statement_timeout='45s'");
 const {rows}=await db.query(`WITH RECURSIVE nodes AS (
  SELECT DISTINCT upper(btrim(farmacia_codigo)) AS site,btrim(origen_id) AS id,btrim(categoria_padre_id) AS parent
  FROM ampedia.categorias
 ), tree AS (
  SELECT site,id FROM nodes WHERE parent='1' AND id<>'1'
  UNION SELECT n.site,n.id FROM nodes n JOIN tree t ON t.site=n.site AND t.id=n.parent
 ), assignments AS MATERIALIZED (
  SELECT upper(btrim(farmacia_codigo)) AS site,btrim(categoria_id) AS id,to_jsonb(a) AS info
  FROM ampedia.articulos_categorias a
 ), flags AS (
  SELECT EXISTS(SELECT 1 FROM tree) AS master,
   EXISTS(SELECT 1 FROM assignments) AS assignments,
   EXISTS(SELECT 1 FROM assignments a JOIN tree t USING(site,id)) AS descendant,
   EXISTS(SELECT 1 FROM assignments a WHERE a.id='1' AND EXISTS(
    SELECT 1 FROM tree t WHERE t.site=a.site AND t.id IN (a.info->>'valor',a.info->>'nivel_1',a.info->>'nivel_2',
    a.info->>'nivel_3',a.info->>'nivel_4',a.info->>'nivel_5',a.info->>'nivel_6',a.info->>'nivel_7',a.info->>'nivel_8'))) AS alternate_path
 )
 SELECT * FROM flags`);
 const flags=rows[0];
 console.log("EMPLOYEE_CATEGORY_STRUCTURE",JSON.stringify(flags));
 const {rows:sites}=await db.query("SELECT DISTINCT upper(btrim(farmacia_codigo)) AS code FROM ampedia.categorias WHERE btrim(categoria_padre_id)='1'");
 const codes=sites.map(r=>r.code);
 if(codes.length){
  const {rows:period}=await db.query("SELECT (current_date-1)::text AS start,current_date::text AS finish");
  await db.query("SET LOCAL statement_timeout='65s'");
  const {rows:status}=await db.query({text:`SELECT coalesce(bool_or(kind='total'),false) AS has_sales,
   coalesce(bool_or(kind='category'),false) AS has_matches,
   coalesce(bool_or(kind='category' AND sales>0),false) AS has_positive_amount
   FROM (${await employeeCategorySQLForSchema("ampedia",db)}) result`,
   values:[period[0].start,period[0].finish,codes,"ampedia"],query_timeout:70000});
  Object.assign(flags,status[0]);
 }
 console.log("EMPLOYEE_CATEGORY_LINKS",JSON.stringify(flags));
 await db.query("ROLLBACK");
}finally{if(db){await db.query("ROLLBACK").catch(()=>{});db.release()}await pool.end()}
