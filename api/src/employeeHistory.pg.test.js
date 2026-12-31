import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {employeeMonthlySQL,employeePerformanceDetailSQL,employeeCategorySQL,employeeCategorySQLForSchema,employeeCategoryCatalogSQL} from "./salesOverview.js";
import {createEmployeeHistory} from "./employeeHistory.js";

test("PostgreSQL: PVP y tickets por empleado coinciden entre origen, cierres y subrangos",{
 skip:!process.env.TEST_DB_URL
},async()=>{
 const schema="emp_ci_"+process.pid;
 const db=new pg.Pool({connectionString:process.env.TEST_DB_URL});
 try{
  await db.query(`CREATE SCHEMA ${schema};
   CREATE TABLE ${schema}.fm_ventas_analitica(
    farmacia_codigo text,sistema_origen text,documento_id text,fecha timestamp,articulo_id text,
    unidades numeric,neto_farmatic numeric,pvp_sin_descuento numeric,coste_historico numeric,
    vendedor_id text,pvp_con_descuento numeric,descuento_operacion_documento numeric,
    descuento_operacion numeric,importe_bruto numeric,descuentos numeric,linea_id text);
   CREATE TABLE ${schema}.fm_ventas_cabeceras(farmacia_codigo text,sistema_origen text,documento_id text,descuento_global_tipo text);
   INSERT INTO ${schema}.fm_ventas_analitica VALUES
    ('EMP-CI-A','erp','1','2026-11-01','p',1,15,20,4,'12',18,0,0,20,2,'1'),
    ('EMP-CI-A','erp','1','2026-11-01','q',2,8,10,3,'12',10,0,0,10,0,'2'),
    ('EMP-CI-A','erp','2','2026-11-02','q',1,10,15,3,'12',15,0,0,15,0,'1'),
    ('EMP-CI-B','erp','1','2026-11-01','q',1,5,7,2,'12',NULL,0,0,7,0,'1');`);
  const scope={schema,tenant:"ampedia",codes:["EMP-CI-A","EMP-CI-B"],from:"2026-11-01",to:"2026-11-30"};
  const service=createEmployeeHistory(db,{detailSQL:employeePerformanceDetailSQL,summarySQL:employeeMonthlySQL,sourceScopes:async()=>[],now:()=>"2026-12-29"});
  const find=(rows,site)=>rows.find(x=>x.code===site&&x.kind==="total");
  const summary=await service.read(scope,false);
  assert.equal(find(summary,"EMP-CI-A").sales,43);
  assert.equal(find(summary,"EMP-CI-A").tickets,2);
  assert.equal(find(summary,"EMP-CI-B").sales,null);
  const raw=await service.read(scope,true);
  assert.equal(find(raw,"EMP-CI-A").sales,43);
  assert.equal(raw.find(x=>x.code==="EMP-CI-A"&&x.kind==="family").tickets,2);
  // Si la segunda lectura intenta acceder al origen, fallará: verifica la cobertura real.
  await db.query(`DROP TABLE ${schema}.fm_ventas_analitica`);
  const cached=await service.read(scope,false);
  assert.deepEqual(find(cached,"EMP-CI-A"),find(summary,"EMP-CI-A"));
  const partial=await service.read({...scope,codes:["EMP-CI-A"],from:"2026-11-02",to:"2026-11-02"},true);
  assert.equal(find(partial,"EMP-CI-A").tickets,1);
  assert.equal(find(partial,"EMP-CI-A").sales,15);
 }finally{
  await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await db.end();
 }
});

test("PostgreSQL: árbol comercial activo (entorno 1), categoría más profunda y totales intactos",{
 skip:!process.env.TEST_DB_URL
},async()=>{
 const schema="emp_cat_ci_"+process.pid;
 const db=new pg.Pool({connectionString:process.env.TEST_DB_URL});
 const fixtureKeys=[schema+"-med",schema+"-para"];
 try{
  await db.query(`CREATE SCHEMA ${schema};
   CREATE TABLE ${schema}.fm_ventas_analitica(
    farmacia_codigo text,sistema_origen text,documento_id text,fecha timestamp,articulo_id text,
    unidades numeric,neto_farmatic numeric,pvp_sin_descuento numeric,coste_historico numeric,
    vendedor_id text,pvp_con_descuento numeric,descuento_operacion_documento numeric,
    descuento_operacion numeric,importe_bruto numeric,descuentos numeric,linea_id text);
   CREATE TABLE ${schema}.fm_ventas_cabeceras(farmacia_codigo text,sistema_origen text,documento_id text,descuento_global_tipo text);
   CREATE TABLE ${schema}.categorias(farmacia_codigo text,origen_id text,categoria_padre_id text,nombre text,entorno text,activa text,nivel text);
   CREATE TABLE ${schema}.articulos_categorias(farmacia_codigo text,articulo_id text,categoria_id text,nivel_1 text,nivel_2 text,nivel_3 text,nivel_4 text,nivel_5 text,nivel_6 text,nivel_7 text,nivel_8 text);
   CREATE TABLE ${schema}.articulos(farmacia_codigo text,origen_id text,familia text);
   CREATE TABLE ${schema}.familias(farmacia_codigo text,origen_id text,nombre text);
   CREATE TABLE ${schema}.sinonimos(farmacia_codigo text,articulo_id text,codigo text);
   INSERT INTO ${schema}.articulos VALUES ('A','P','F1'),('A','000027','F1'),('A','9','F2'),('A','0009',NULL),('B','P',NULL);
   INSERT INTO ${schema}.familias VALUES ('A','F1','2022 HIGIENE CAPILAR'),('A','F2','2022 COMPLEMENTOS ORALES');
   INSERT INTO ${schema}.sinonimos VALUES ('A','P','ALIAS-P'),('B','P','ALIAS-P');
   INSERT INTO ${schema}.categorias VALUES
    ('A','1','0','GENERAL','2','1','1'),('A','2',' 0 ','Dental','1','1','1'),
    ('A','3','2','Cepillos','1','1','2'),('A','12',' 3 ','Infantil dental','1','1','3'),
    ('A','4','99','Pasta','1','1','3'),('A','6','0','Sin ventas','1','1','1'),
    ('A','7','0','Nutrición','1','1','1'),('A','10','0','Nutrición','1','1','1'),('A','11','0','','1','1','1'),
    ('A','8','1','OTRAS','2','1','2'),('A','9','8','No incluida','2','1','3'),
    ('A','15','0','Inactiva','1','0','1'),('A','16','15','Inactiva hija','1','0','3'),
    ('B','2','0','Capilar','1','1','1'),('B','3','2','Champú','1','1','2');
   INSERT INTO ${schema}.articulos_categorias(farmacia_codigo,articulo_id,categoria_id,nivel_1,nivel_2) VALUES
    (' a ',' p ',' 12 ','3','2'),('A','P','12','3','2'),
    ('A','P','6','0',NULL),('A','P','16','15',NULL),
    ('A','27','4','99','2'),('A','27','6','0',NULL),
    ('A','0009','2','0',NULL),('A','9','9','8','1'),('B','p','3','2','0');
   INSERT INTO ${schema}.fm_ventas_analitica VALUES
    ('A','erp','1','2026-11-01','p',1,15,20,4,'12',18,0,0,20,2,'1'),
    ('A','erp','1','2026-11-01','000027',2,8,10,3,'12',10,0,0,10,0,'2'),
    ('A','erp','1','2026-11-01','9',1,5,5,3,'12',5,0,0,5,0,'3'),
    ('B','erp','1','2026-11-01','p',1,5,7,2,'12',NULL,0,0,7,0,'1');`);
  const {rows:families}=await db.query(`INSERT INTO farmetrica.familias_globales(cliente_slug,clave,nombre,segmento)
   VALUES ('ampedia',$1,'Medicación de prueba','MEDICACION'),('ampedia',$2,'Parafarmacia de prueba','PARAFARMACIA')
   RETURNING id,segmento`,fixtureKeys);
  const segmentId=segment=>families.find(f=>f.segmento===segment).id;
  await db.query(`INSERT INTO farmetrica.familias_globales_articulos(cliente_slug,farmacia_codigo,articulo_origen_id,familia_id,metodo)
    VALUES ('ampedia','A','p',$1,'familia_local'),('ampedia','A','000027',$2,'familia_local')`,[segmentId("MEDICACION"),segmentId("PARAFARMACIA")]);
  const scope={schema,tenant:"ampedia",codes:["A","B"],from:"2026-11-01",to:"2026-11-30"};
  const service=createEmployeeHistory(db,{detailSQL:employeeCategorySQLForSchema,summarySQL:employeeMonthlySQL,sourceScopes:async()=>[],
   tableName:"fm_employee_categories_months_v6",refreshUnlinkedCategories:true,now:()=>"2026-12-29"});
  const catalog=await db.query(employeeCategoryCatalogSQL(schema,{families:true}),[scope.codes]);
  assert.deepEqual(catalog.rows.filter(r=>r.code==="A").map(r=>r.name).sort(),["CAPILAR","COMPLEMENTOS ORALES","DENTAL"].sort());
  assert.deepEqual(catalog.rows.filter(r=>r.code==="B").map(r=>r.name),["CAPILAR"]);
  const rows=await service.read(scope,true);
  const find=(code,kind,family)=>rows.find(r=>r.code===code&&r.kind===kind&&r.family===family);
  assert.equal(find("A","total",null).sales,33);
  assert.equal(find("A","total",null).tickets,1);
  for(const [segment,sales] of [["MEDICACION",18],["PARAFARMACIA",10],["SIN_DETERMINAR",5]]){
   assert.equal(find("A","segment",segment).sales,sales);
   assert.equal(find("A","segment",segment).tickets,1);
  }
  assert.equal(find("A","category_segment","MEDICACION").sales,18);
  assert.equal(find("A","category_segment","PARAFARMACIA").sales,10);
  assert.equal(find("A","category","DENTAL").sales,28);
  assert.equal(find("A","category","DENTAL").categoryId,"excel:dental");
  assert.equal(find("A","category","INFANTIL DENTAL"),undefined);
  assert.equal(find("A","category","DENTAL").tickets,1);
  assert.equal(find("A","category","COMPLEMENTOS ORALES").sales,5);
  assert.equal(find("A","category","CAPILAR"),undefined);
  assert.equal(find("A","category","CEPILLOS"),undefined);
  assert.equal(find("A","category","PASTA"),undefined);
  assert.equal(find("A","category","GENERAL"),undefined);
  assert.equal(find("A","category","NO INCLUIDA"),undefined);
  assert.equal(find("B","category","CHAMPÚ"),undefined);
  assert.equal(find("B","category","CAPILAR").sales,null);
  assert.equal(find("B","category","DENTAL"),undefined);
  await db.query(`DROP TABLE ${schema}.fm_ventas_analitica`);
  const sorted=rows=>[...rows].sort((a,b)=>JSON.stringify([a.code,a.sellerId,a.month,a.kind,a.categoryId,a.family]).localeCompare(JSON.stringify([b.code,b.sellerId,b.month,b.kind,b.categoryId,b.family])));
  assert.deepEqual(sorted(await service.read(scope,true)),sorted(rows));
 }finally{
  await db.query("DELETE FROM farmetrica.familias_globales_articulos WHERE cliente_slug='ampedia' AND familia_id IN (SELECT id FROM farmetrica.familias_globales WHERE cliente_slug='ampedia' AND clave=ANY($1::text[]))",[fixtureKeys]);
  await db.query("DELETE FROM farmetrica.familias_globales WHERE cliente_slug='ampedia' AND clave=ANY($1::text[])",[fixtureKeys]);
  await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await db.end();
 }
});
