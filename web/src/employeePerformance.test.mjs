import test from "node:test";
import assert from "node:assert/strict";
import {performanceRows,summary} from "./employeePerformance.js";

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
