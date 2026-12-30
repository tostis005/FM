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

test("PostgreSQL: sólo categorías padre 1, descendientes deduplicados y totales intactos",{
 skip:!process.env.TEST_DB_URL
},async()=>{
 const schema="emp_cat_ci_"+process.pid;
 const db=new pg.Pool({connectionString:process.env.TEST_DB_URL});
 try{
  await db.query(`CREATE SCHEMA ${schema};
   CREATE TABLE ${schema}.fm_ventas_analitica(
    farmacia_codigo text,sistema_origen text,documento_id text,fecha timestamp,articulo_id text,
    unidades numeric,neto_farmatic numeric,pvp_sin_descuento numeric,coste_historico numeric,
    vendedor_id text,pvp_con_descuento numeric,descuento_operacion_documento numeric,
    descuento_operacion numeric,importe_bruto numeric,descuentos numeric,linea_id text);
   CREATE TABLE ${schema}.fm_ventas_cabeceras(farmacia_codigo text,sistema_origen text,documento_id text,descuento_global_tipo text);
   CREATE TABLE ${schema}.categorias(farmacia_codigo text,origen_id text,categoria_padre_id text,nombre text);
   CREATE TABLE ${schema}.articulos_categorias(farmacia_codigo text,articulo_id text,categoria_id text);
   CREATE TABLE ${schema}.articulos(farmacia_codigo text,origen_id text);
   CREATE TABLE ${schema}.sinonimos(farmacia_codigo text,articulo_id text,codigo text);
   INSERT INTO ${schema}.articulos VALUES ('A','P'),('A','000027'),('A','9'),('A','0009'),('B','P');
   INSERT INTO ${schema}.sinonimos VALUES ('A','P','ALIAS-P'),('B','P','ALIAS-P');
   INSERT INTO ${schema}.categorias VALUES
    ('A','1',NULL,'GENERAL'),('A','2',' 1 ','Dental'),('A','3','2','Cepillos'),('A','12',' 3 ','Infantil dental'),
    ('A','4','2','Pasta'),('A','6','1','Sin ventas'),('A','7','1','Nutrición'),('A','10','1','Nutrición'),('A','11','1',''),
    ('A','8',NULL,'OTRAS'),('A','9','8','No incluida'),
    ('B','1',NULL,'GENERAL'),('B','2','1','Capilar'),('B','3','2','Champú');
   INSERT INTO ${schema}.articulos_categorias VALUES
    (' a ',' alias-p ',' 12 '),('A','ALIAS-P','12'),('A','27','4'),('A','27','2'),('A','0009','2'),('A','9','9'),('B','p','3');
   INSERT INTO ${schema}.fm_ventas_analitica VALUES
    ('A','erp','1','2026-11-01','p',1,15,20,4,'12',18,0,0,20,2,'1'),
    ('A','erp','1','2026-11-01','000027',2,8,10,3,'12',10,0,0,10,0,'2'),
    ('A','erp','1','2026-11-01','9',1,5,5,3,'12',5,0,0,5,0,'3'),
    ('B','erp','1','2026-11-01','p',1,5,7,2,'12',NULL,0,0,7,0,'1');`);
  const scope={schema,tenant:"ampedia",codes:["A","B"],from:"2026-11-01",to:"2026-11-30"};
  const service=createEmployeeHistory(db,{detailSQL:employeeCategorySQLForSchema,summarySQL:employeeMonthlySQL,sourceScopes:async()=>[],
   tableName:"fm_employee_categories_months_v5",refreshUnlinkedCategories:true,now:()=>"2026-12-29"});
  const catalog=await db.query(employeeCategoryCatalogSQL(schema),[scope.codes]);
  assert.deepEqual(catalog.rows.filter(r=>r.code==="A").map(r=>r.name).sort(),["CATEGORÍA 11","DENTAL","NUTRICIÓN (10)","NUTRICIÓN (7)","SIN VENTAS"].sort());
  assert.deepEqual(catalog.rows.filter(r=>r.code==="B").map(r=>r.name),["CAPILAR"]);
  const rows=await service.read(scope,true);
  const find=(code,kind,family)=>rows.find(r=>r.code===code&&r.kind===kind&&r.family===family);
  assert.equal(find("A","total",null).sales,33);
  assert.equal(find("A","category","DENTAL").sales,28);
  assert.equal(find("A","category","DENTAL").categoryId,"2");
  assert.equal(find("A","category","INFANTIL DENTAL"),undefined);
  assert.equal(find("A","category","DENTAL").tickets,1);
  assert.equal(find("A","category","CEPILLOS"),undefined);
  assert.equal(find("A","category","PASTA"),undefined);
  assert.equal(find("A","category","GENERAL"),undefined);
  assert.equal(find("A","category","NO INCLUIDA"),undefined);
  assert.equal(find("B","category","CHAMPÚ"),undefined);
  assert.equal(find("B","category","CAPILAR").sales,null);
  assert.equal(find("B","category","DENTAL"),undefined);
  await db.query(`DROP TABLE ${schema}.fm_ventas_analitica`);
  const sorted=rows=>[...rows].sort((a,b)=>JSON.stringify([a.code,a.sellerId,a.month,a.kind,a.categoryId]).localeCompare(JSON.stringify([b.code,b.sellerId,b.month,b.kind,b.categoryId])));
  assert.deepEqual(sorted(await service.read(scope,true)),sorted(rows));
 }finally{
  await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await db.end();
 }
});
