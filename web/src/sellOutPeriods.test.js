import test from "node:test";
import assert from "node:assert/strict";
import {loadSellOut} from "./sellOutPeriods.js";

test("Sell out cubre años bisiestos sin duplicar la referencia corta",async()=>{
 const parts=[];
 const rows=await loadSellOut({desde:"2024-01-01",hasta:"2024-12-31",base:"2023-02-01",end:"2023-02-01"},async part=>{
  parts.push(part);
  const days=(Date.parse(part.hasta)-Date.parse(part.desde))/86400000+1;
  return [{p:0,product:"123456",units:days,net:-days,cost:0,gross:parts.length===2?null:days},
   {p:1,site:"WAO",mon:"2023-02",units:1},{p:null,lab:"L",brand:"B"}];
 },()=>{});
 assert.equal(rows.length,3);
 assert.equal(rows[0].units,366);
 assert.equal(rows[0].net,-366);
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
