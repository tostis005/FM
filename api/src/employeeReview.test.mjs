import test from "node:test";
import assert from "node:assert/strict";
import {setupEmployeeReviews} from "./employeeReviews.js";
import {employeeCategorySQL} from "./salesOverview.js";
import {segmentReport,segmentComparisons,employeeKey,employeeEvolution} from "../../web/src/employeePerformance.js";

const row=(month,sales,tickets,pharmacyId=1)=>({kind:"total",sellerId:"7",pharmacyId,month,sales,tickets,units:10});
test("Segmentos ponderados, mixtos y códigos locales",()=>{
 const a=row("2026-01",120,3),b=row("2026-02",20,1),c=row("2026-01",10,1,2);
 const data=[{...a,kind:"segment",family:"MEDICACION",sales:90},{...a,kind:"segment",family:"PARAFARMACIA",sales:30}];
 const report=segmentReport(data,null,"",[employeeKey(a),employeeKey(c)],[a,b,c]);
 assert.equal(report.employees.size,2);
 assert.deepEqual(report.employees.get(employeeKey(a)).map(r=>r.average),[35,30,10]);
 assert.equal(report.total.get("all")[0].tickets,5);
 const prior=segmentReport([],null,"",[employeeKey(a)],[row("2025-01",100,2)],1);
 const [jan]=segmentComparisons(report,prior,"monthly");
 assert.equal(jan.delta,2);assert.equal(jan.growth,30);
 assert.equal(segmentComparisons(report,prior,"monthly")[3].growth,null);
 assert.equal(employeeEvolution([],prior.monthly.get("2026-01").slice(0,1),{valid:true,from:"2026-01-01",to:"2026-01-31"})[0].previous,50);
});
test("Categoría y segmento aplican el catálogo local, respetando importes desconocidos",()=>{
 const r=row("2026-01",20,1),item={...r,kind:"category_segment",family:"MEDICACION",categoryId:"a",sales:null};
 const result=segmentReport([item,{...item,categoryId:"b",sales:80}],[{pharmacyId:1,name:"Dental",categoryId:"a"}],"Dental",[employeeKey(r)],[r]);
 assert.equal(result.total.get("all")[1].sales,null);
 assert.equal(result.total.get("all")[1].tickets,1);
});
test("Marcas sobre la misma clasificación y vendedor parametrizado",()=>{
 const sql=employeeCategorySQL("demo",{articles:true,families:true,brands:["marca_comercial"]});
 assert.match(sql,/btrim\(v.vendedor_id::text\)=\$5/);
 assert.match(sql,/a.marca_comercial/);
 assert.match(sql,/JOIN mapped m USING/);
 assert.doesNotMatch(employeeCategorySQL("demo",{segments:true}),/brand_refs/);
});
test("Ficha aislada por cliente, farmacia, empleado y año con control de versión",async()=>{
 let get,put;
 const queries=[];
 setupEmployeeReviews({get:(_,f)=>get=f,put:(_,f)=>put=f},{async query(sql,args){queries.push([sql,args]);return {rows:[]}}},{requireTenantAdmin:()=>[]});
 const req={context:{role:"administrador",modules:{ventas:true},sections:{ventas:true},client:{slug:"t"},allowedPharmacyIds:[1]},query:{site:"2",seller:"5",year:"2026"}};
 const res={setHeader(){},status(n){this.code=n;return this},json(x){return x}};
 await get(req,res,assert.fail);assert.equal(res.code,403);
 req.query.site="1";req.context.role="gestor";
 await get(req,res,assert.fail);assert.equal(res.code,403);assert.equal(queries.length,0);
 req.context.role="administrador";
 assert.deepEqual(await get(req,res,assert.fail),{data:{},version:0});
 assert.deepEqual(queries.at(-1)[1],["t",1,"5",2026]);
 req.body={data:{month1:"abc"},version:1};await put(req,res,assert.fail);assert.equal(res.code,400);
 req.body.data.month1="100";await put(req,res,assert.fail);assert.equal(res.code,409);
 assert.equal(queries.at(-1)[1][5],1);
});
