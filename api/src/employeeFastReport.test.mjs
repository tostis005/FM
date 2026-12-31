import test from "node:test";
import assert from "node:assert/strict";
import {setupSalesOverview} from "./salesOverview.js";
import {employeeKey,unpackCategories,reportCategoryComparison,employeeSegmentSummary} from "../../web/src/employeePerformance.js";

test("Respuesta compacta por empleado, con meses pendientes y códigos locales",async()=>{
 let route;
 const app={get(path,handler){if(path.endsWith("rendimiento-empleados-categorias"))route=handler}};
 const pool={async query(q){
  if(q.text?.includes("FROM category_labels"))return {rows:[{code:"ABA",name:"Dental",categoryId:"1"}]};
  return {rows:[]};
 }};
 const record={code:"ABA",month:"2026-01",sellerId:"7",kind:"total",tickets:3,units:5,sales:90};
 const categoryHistory={async read(scope,detail,{cachedOnly,onMissing}){
  assert.equal(cachedOnly,true);
  onMissing([{from:"2026-03-01",to:"2026-03-31",codes:["VAL"]}]);
  return [record,{...record,code:"VAL"},{...record,code:"OTRA"},
   {...record,kind:"category",categoryId:"1",family:"Dental",sales:60},
   {...record,kind:"segment",family:"MEDICACION",sales:50,tickets:2},
   {...record,kind:"segment",family:"PARAFARMACIA",sales:40,tickets:2}];
 }};
 setupSalesOverview(app,pool,{requireTenant:()=>[],categoryHistory});
 const req={context:{role:"gestor",client:{schema:"demo",slug:"test"},sections:{ventas:true},modules:{ventas:true},
  allowedPharmacyIds:[1,2],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"},{id:2,databaseCode:"VAL",name:"Norte"}]},
  query:{desde:"2026-01-01",hasta:"2026-03-31",compacto:"1",cierres:"1"}};
 let body;
 await route(req,{setHeader(){},json(data){body=data}},assert.fail);
 assert.equal(body.sellers.length,2);
 assert.deepEqual(body.pending,[{from:"2026-03-01",to:"2026-03-31",ids:[2]}]);
 const {rows,categories}=unpackCategories(body);
 assert.equal(rows.length,5);
 const keys=[employeeKey(rows[0])];
 const totals=employeeSegmentSummary(rows,categories,"",keys,rows.filter(r=>r.kind==="total"));
 assert.equal(totals.MEDICACION.average,25);
 assert.equal(totals.PARAFARMACIA.average,20);
 const opts={catalog:categories,priorCatalog:categories,groups:["Dental"],keys,priorReady:true};
 const prior=rows.map(r=>({...r,sales:r.sales/2}));
 const [growth]=reportCategoryComparison(rows,prior,opts);
 assert.equal(growth.sales,60);assert.equal(growth.growth,100);assert.equal(growth.average,20);
 const [unknown]=reportCategoryComparison(rows,prior,{...opts,keys:[...keys,employeeKey(rows[1])]});
 assert.equal(unknown.sales,null);
 assert.equal(unknown.growth,null);
});


test("La API devuelve 202 al preparar históricos y no espera la consulta de ventas",async()=>{
 const routes=new Map();
 const app={get(path,...args){routes.set(path,args.at(-1))}};
 const history={async prepare(s){
  assert.deepEqual(s.codes,["ABA"]);return {missing:3,failed:0};
 }};
 const pool={async query(){assert.fail("No leer catálogo ni nombres si aún se está preparando")}};
 setupSalesOverview(app,pool,{requireTenant:()=>[],categoryHistory:history,summaryHistory:history});
 const context={role:"gestor",client:{schema:"demo",slug:"test"},sections:{ventas:true},modules:{ventas:true},
  allowedPharmacyIds:[1],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"}]};
 const query={desde:"2026-01-01",hasta:"2026-03-31",farmacias:"1",compacto:"1",preparar:"1"};
 const invoke=async(path,overrides={})=>{
  const res={code:200,status(n){this.code=n;return this},setHeader(){},json(data){this.data=data;return this}};
  await routes.get("/api/analytics/ventas/"+path)({context,query:{...query,...overrides}},res,assert.fail);
  return res;
 };
 for(const path of ["rendimiento-empleados-categorias","rendimiento-empleados-mensual"]){
  const res=await invoke(path);
  assert.equal(res.code,202);
  assert.deepEqual(res.data,{status:"preparing",missing:3,retryAfterMs:3000});
  assert.equal((await invoke(path,{farmacias:"2"})).code,403);
 }
});
