import test from "node:test";
import assert from "node:assert/strict";
import {setupSalesOverview,employeePerformanceSQL,employeePerformanceDetailSQL,employeeMonthlySQL} from "./salesOverview.js";
import {retailLines} from "./retailSales.js";

test("La consulta conserva la identidad del documento y el PVP de Sell out",()=>{
 const sql=employeePerformanceSQL("demo");
 assert.match(sql,/GROUP BY farmacia_codigo,sistema_origen,documento_id/);
 assert.match(sql,/GROUP BY t.farmacia_codigo,h.empleado_id/);
 assert.match(sql,/pvp_con_descuento AS venta/);
 assert.match(sql,/count\(venta\)=count\(\*\)/);
 assert.throws(()=>employeePerformanceSQL('no"valido'));
 assert.doesNotMatch(retailLines("demo","$3","$1","$2"),/coste_historico,sistema_origen/);
});

test("Rendimiento exige ventas y limita la consulta a farmacias autorizadas",async()=>{
 let route,query,released=false;
 const app={get(path,fn){if(path.endsWith("/rendimiento-empleados"))route=fn}};
 const pool={async connect(){return {
  async query(q){if(typeof q==="string")return;
   query=q;return {rows:[{code:"ABA",sellerId:null,tickets:2,units:4,sales:80}]};
  },release(){released=true}
 }}};
 setupSalesOverview(app,pool,{requireTenant:()=>[]});
 const context={role:"gestor",client:{schema:"demo",slug:"test"},sections:{},modules:{ventas:true},
  allowedPharmacyIds:[1],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"}]};
 const req={context,query:{desde:"2026-01-01",hasta:"2026-01-31",farmacias:"2"}};
 const res={status(code){this.code=code;return this},json(data){this.data=data},setHeader(){}};
 const run=()=>route(req,res,e=>{throw e});
 await run();assert.equal(res.code,403);
 context.sections.ventas=true;
 await run();assert.equal(res.code,403);assert.equal(query,undefined);
 req.query.farmacias="1";
 await run();assert.deepEqual(query.values,["2026-01-01","2026-01-31",["ABA"]]);
 assert.equal(res.data.rows[0].pharmacy,"Centro");
 assert.equal(released,true);
});

test("Detalle conserva documentos, separa total y familia y delimita el maestro al cliente",()=>{
 const sql=employeePerformanceDetailSQL("demo");
 assert.match(sql,/GROUPING SETS \(\(\),\(g\.nombre\)\)/);
 assert.match(sql,/a\.cliente_slug=\$4/);
 assert.match(sql,/pvp_con_descuento AS venta/);
 assert.match(sql,/v\.sistema_origen,v\.documento_id/);
 assert.match(sql,/count\(v\.venta\)=count\(\*\)/);
 assert.throws(()=>employeePerformanceDetailSQL('no"valido'));
});

test("El detalle tiene el mismo control de acceso y pasa el cliente a la consulta",async()=>{
 let route,query,released=false;
 const app={get(path,fn){if(path.endsWith("/rendimiento-empleados-detalle"))route=fn}};
 const pool={async connect(){return {
  async query(q){if(typeof q==="string")return;query=q;
   return {rows:[{code:"ABA",sellerId:"12",month:"2026-01",kind:"total",sales:80,units:4,tickets:2}]};
  },release(){released=true}
 }}};
 setupSalesOverview(app,pool,{requireTenant:()=>[]});
 const req={context:{role:"gestor",client:{schema:"demo",slug:"test"},sections:{ventas:true},modules:{ventas:true},
  allowedPharmacyIds:[1],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"}]},
  query:{desde:"2026-01-01",hasta:"2026-01-31",farmacias:"2"}};
 const res={status(code){this.code=code;return this},json(data){this.data=data},setHeader(){}};
 const run=()=>route(req,res,e=>{throw e});
 await run();assert.equal(res.code,403);assert.equal(query,undefined);
 req.query.farmacias="1";await run();
 assert.deepEqual(query.values,["2026-01-01","2026-01-31",["ABA"],"test"]);
 assert.equal(res.data.rows[0].pharmacy,"Centro");
 assert.equal(released,true);
});

test("El resumen mensual evita el maestro de familias y ambas consultas reutilizan el vendedor de la vista",()=>{
 const summary=employeeMonthlySQL("demo"),detail=employeePerformanceDetailSQL("demo");
 assert.doesNotMatch(summary,/familias_globales/);
 for(const sql of [summary,detail]){
  assert.match(sql,/vendedor_id/);
  assert.match(sql,/YYYY-MM-DD/);
  // retailLines mantiene la cabecera únicamente para prorratear descuentos globales.
  assert.equal((sql.match(/fm_ventas_cabeceras/g)||[]).length,1);
  assert.match(sql,/pvp_con_descuento AS venta/);
 }
});
