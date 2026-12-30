import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {employeeMonthlySQL,employeePerformanceDetailSQL} from "./salesOverview.js";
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
