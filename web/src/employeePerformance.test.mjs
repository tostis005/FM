import test from "node:test";
import assert from "node:assert/strict";
import {performanceRows,summary,employeeTotals,employeeKey,categoryMatrix,employeeEvolution,previousYear,difference} from "./employeePerformance.js";

test("Peso por farmacia, códigos repetidos y medias ponderadas",()=>{
 const rows=performanceRows([
  {pharmacyId:1,sellerId:"1",sales:90,units:6,tickets:3},
  {pharmacyId:1,sellerId:null,sales:10,units:1,tickets:1},
  {pharmacyId:2,sellerId:"1",sales:70,units:7,tickets:1}
 ]);
 assert.deepEqual(rows.map(r=>r.share),[90,10,100]);
 assert.equal(rows[1].name,"Sin vendedor");
 assert.equal(rows[0].average,30);
 assert.equal(rows[0].unitsPerTicket,2);
 assert.equal(summary(rows).average,34);
 assert.equal(summary(rows).unitsPerTicket,2.8);
 assert.equal(summary(rows.slice(0,2)).average,25);
});
test("PVP incompleto, devoluciones y divisores a cero",()=>{
 const rows=performanceRows([
  {pharmacyId:1,sales:null,units:2,tickets:1},
  {pharmacyId:1,sales:50,units:3,tickets:1},
  {pharmacyId:2,sales:-20,units:-1,tickets:1},
  {pharmacyId:2,sales:20,units:1,tickets:1}
 ]);
 assert.equal(summary(rows).sales,null);
 assert.equal(rows[0].average,null);
 assert.equal(rows[2].average,-20);
 assert.ok(rows.every(r=>r.share===null));
 assert.equal(summary([]).unitsPerTicket,null);
});

test("Familias mixtas no duplican tickets globales y los códigos se mantienen por farmacia",()=>{
 const base={pharmacyId:1,pharmacy:"Centro",sellerId:"12",month:"2026-01",sales:60,units:4,tickets:2};
 const records=[{...base,kind:"total"},{...base,kind:"family",family:"Capilar",sales:25},
  {...base,kind:"family",family:"Dental",sales:35},{...base,kind:"total",month:"2026-02",sales:120,tickets:3},
  {...base,kind:"total",pharmacyId:2,pharmacy:"Otra",sales:30,tickets:1}];
 const rows=employeeTotals(records);
 assert.equal(rows.length,2);
 assert.equal(rows[0].tickets,5);
 assert.equal(rows[0].average,36);
 assert.equal(categoryMatrix(records).rows[0].categories.Capilar.sales,25);
 const period={valid:true,from:"2026-01-01",to:"2026-03-31"};
 const prior=[{...base,kind:"total",month:"2025-01",sales:40}];
 assert.deepEqual(employeeEvolution(records,prior,period,employeeKey(base)).map(r=>[r.current,r.previous]),[[30,20],[40,null],[null,null]]);
 assert.equal(previousYear({valid:true,from:"2024-02-29",to:"2024-02-29"}).from,"2023-02-28");
 assert.equal(difference(null,4),null);
});
test("PVP incompleto en un mes no se convierte en cero",()=>{
 const row={kind:"total",pharmacyId:1,sellerId:"1",sales:null,tickets:1,units:1};
 assert.equal(employeeTotals([row,{...row,sales:30}])[0].average,null);
});
