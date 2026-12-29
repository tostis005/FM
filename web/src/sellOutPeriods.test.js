import test from "node:test";
import assert from "node:assert/strict";
import {loadSellOut} from "./sellOutPeriods.js";

test("Sell out cubre años bisiestos sin duplicar la referencia corta",async()=>{
 const parts=[];
 const rows=await loadSellOut({desde:"2024-01-01",hasta:"2024-12-31",base:"2023-02-01",end:"2023-02-01"},async part=>{
  parts.push(part);
  const days=(Date.parse(part.hasta)-Date.parse(part.desde))/86400000+1;
  return [{p:0,product:"123456",units:days,farmatic:days*2,net:-days,cost:0,gross:parts.length===2?null:days},
   {p:1,site:"WAO",mon:"2023-02",units:1},{p:null,lab:"L",brand:"B"}];
 },()=>{});
 assert.equal(rows.length,3);
 assert.equal(rows[0].units,366);
 assert.equal(rows[0].net,-366);
 assert.equal(rows[0].farmatic,732);
 assert.equal(rows[0].gross,null);
 assert.equal(rows[1].units,1);
 for(let i=1;i<parts.length;i++)assert.equal(Date.parse(parts[i].desde)-Date.parse(parts[i-1].hasta),86400000);
});
test("Sell out no entrega un total parcial si falla un tramo",async()=>{
 let i=0;
 await assert.rejects(loadSellOut({desde:"2026-01-01",hasta:"2026-02-28",base:"2025-01-01",end:"2025-02-28"},async()=>{
  if(i++)throw Error("fallo");
  return [{p:0,units:1}];
 },()=>{}),/fallo/);
});

test("Resumen anual en una sola petición y recuperación sin duplicar la referencia",async()=>{
 const range={desde:"2026-01-01",hasta:"2026-12-28",base:"2025-01-01",end:"2025-01-01"};
 let calls=0;
 const read=async q=>{
  calls++;
  const days=(Date.parse(q.hasta)-Date.parse(q.desde))/86400000+1;
  return [{p:0,site:"A",mon:"2026-01",units:days,net:1,gross:1,cost:0},{p:1,site:"A",mon:"2025-01",units:1,net:1,gross:1,cost:0}];
 };
 const first=await loadSellOut(range,read,()=>{},null,366);
 assert.equal(calls,1);
 const fallback=await loadSellOut(range,async q=>{
  if(Date.parse(q.hasta)-Date.parse(q.desde)>27*86400000)throw Object.assign(Error("timeout"),{status:504});
  return read(q);
 },()=>{},null,366);
 assert.equal(fallback[0].units,first[0].units);
 assert.equal(fallback[1].units,1);
});
test("Los reintentos trimestrales preservan los cierres de cada mes",async()=>{
 const parts=[];
 await loadSellOut({desde:"2026-01-01",hasta:"2026-12-28",base:"2025-01-01",end:"2025-12-28"},async q=>{
  parts.push(q);return [];
 },()=>{},null,84);
 assert.deepEqual(parts.map(p=>p.hasta),["2026-03-31","2026-06-30","2026-09-30","2026-12-28"]);
});
test("Los tramos largos no dividen meses completos ni pierden días al comparar",async()=>{
 const parts=[];
 const result=await loadSellOut({desde:"2023-12-29",hasta:"2026-12-28",base:"2022-12-29",end:"2025-12-28"},async q=>{
  parts.push(q);
  return [{p:0,product:"p",units:(Date.parse(q.hasta)-Date.parse(q.desde))/86400000+1},
   {p:1,product:"p",units:(Date.parse(q.end)-Date.parse(q.base))/86400000+1}];
 },()=>{},null,366);
 assert.equal(result[0].units,1096);
 assert.equal(result[1].units,1096);
 assert.equal(parts[0].desde,"2023-12-29");
 assert.equal(parts.at(-1).hasta,"2026-12-28");
 for(let i=1;i<parts.length;i++){
  assert.match(parts[i].desde,/-01$/);
  assert.match(parts[i].base,/-01$/);
  assert.equal(Date.parse(parts[i].desde)-Date.parse(parts[i-1].hasta),86400000);
 }
});
