import test from "node:test";
import assert from "node:assert/strict";
import {PROMOTION_CN_BATCH_SIZE,requestPromotionBatches,loadPromotionHistoryInBatches,loadResilientPromotionHistory}
 from "./promotionHistoryBatches.js";

test("500 CN se consultan en cinco lotes de 100 con máximo dos simultáneos",async()=>{
 const cns=Array.from({length:500},(_,i)=>String(i).padStart(6,"0"));
 let active=0,maxActive=0;
 const requests=[];
 const result=await requestPromotionBatches(cns,async(batch,index)=>{
  active++;maxActive=Math.max(maxActive,active);
  requests.push({size:batch.length,index});
  await Promise.resolve();
  active--;
  return index;
 });
 assert.equal(PROMOTION_CN_BATCH_SIZE,100);
 assert.equal(requests.length,5);
 assert.ok(requests.every(x=>x.size===100));
 assert.ok(maxActive<=2);
 assert.deepEqual(result,[0,1,2,3,4]);
});

test("agrega cantidades, importes y stock de los lotes sin perder farmacias",async()=>{
 const cns=Array.from({length:500},(_,i)=>String(i).padStart(6,"0"));
 let calls=0;
 const out=await loadPromotionHistoryInBatches(cns,async batch=>{
  calls++;
  assert.ok(batch.length<=100);
  return {
   periods:{previous:{"1":7,"2":0},year:{"1":2}},
   amounts:{previous:{"1":53.8},year:{"1":12}},
   stock:{"1":4,"2":0},
   stockUpdatedAt:"2026-11-06T08:00:00Z",
   stockUnavailable:false
  };
 });
 assert.equal(calls,5);
 assert.deepEqual(out.periods,{previous:{"1":35,"2":0},year:{"1":10}});
 assert.deepEqual(out.amounts,{previous:{"1":269},year:{"1":60}});
 assert.deepEqual(out.stock,{"1":20,"2":0});
 assert.equal(out.stockUnavailable,false);
});

test("stock no completo en un lote no se muestra como total real",async()=>{
 const out=await loadPromotionHistoryInBatches(
  Array.from({length:150},(_,i)=>String(i).padStart(6,"0")),
  async (_batch,index)=>({
   periods:{previous:{"1":index+1}},amounts:{},
   stock:{"1":index?5:7,"2":3},
   stockMissingPharmacyIds:index?["1"]:[],
   stockUnavailable:false
  })
 );
 assert.deepEqual(out.periods,{previous:{"1":3}});
 assert.deepEqual(out.stock,{"1":12,"2":6});
 assert.deepEqual(out.stockPartialPharmacyIds,["1"]);
});

test("si una petición falla, no presenta un histórico parcial",async()=>{
 await assert.rejects(()=>loadPromotionHistoryInBatches(
  Array.from({length:240},(_,i)=>String(i).padStart(6,"0")),
  async (_batch,index)=>{
   if(index===1)throw Error("Tiempo agotado");
   return {periods:{previous:{"1":1}},stock:{}};
  }
 ),/Tiempo agotado/);
});

test("800 CN generan ocho lotes exactos y resultados completos",async()=>{
 const cns=Array.from({length:800},(_,i)=>String(i).padStart(6,"0"));
 const sizes=[];
 const result=await loadPromotionHistoryInBatches(cns,async batch=>{
  sizes.push(batch.length);
  return {periods:{previous:{"1":batch.length}},amounts:{previous:{"1":batch.length*1.5}},
   stock:{"1":batch.length},stockUnavailable:false};
 });
 assert.equal(sizes.length,8);
 assert.ok(sizes.every(n=>n===100));
 assert.deepEqual(result.periods,{previous:{"1":800}});
 assert.deepEqual(result.amounts,{previous:{"1":1200}});
 assert.deepEqual(result.stock,{"1":800});
});

test("700 CN conservan stock confirmado de todas las farmacias aunque falle un lote",async()=>{
 const cns=Array.from({length:700},(_,i)=>String(i).padStart(6,"0"));
 const result=await loadPromotionHistoryInBatches(cns,async (_batch,index)=>({
  periods:{previous:{"1":3,"2":2,"3":1}},
  amounts:{previous:{"1":4}},
  stock:index===2?{}:{"1":4,"2":2,"3":0},
  stockUnavailable:index===2,
  stockMissingPharmacyIds:index===4?["2"]:[],
 }),{pharmacyIds:["1","2","3"]});
 assert.deepEqual(result.periods,{previous:{"1":21,"2":14,"3":7}});
 assert.deepEqual(result.stock,{"1":24,"2":12,"3":0});
 assert.equal(result.stockUnavailable,true);
 assert.deepEqual(result.stockPartialPharmacyIds.sort(),["1","2","3"]);
});
test("700 CN con stock nulo en una farmacia no borran las otras sumas",async()=>{
 const cns=Array.from({length:700},(_,i)=>String(i).padStart(6,"0"));
 const result=await loadPromotionHistoryInBatches(cns,async (_batch,index)=>({
  periods:{},amounts:{},
  stock:{"1":2,"2":0,"3":6},
  stockMissingPharmacyIds:index===3?["2"]:[],
  stockUnavailable:false
 }),{pharmacyIds:["1","2","3"]});
 assert.deepEqual(result.stock,{"1":14,"2":0,"3":42});
 assert.deepEqual(result.stockPartialPharmacyIds,["2"]);
 assert.equal(result.stockUnavailable,false);
});

const cnList=n=>Array.from({length:n},(_,i)=>String(i).padStart(6,"0"));
const sectionData=(batch,section)=>section==="sales"?
 {periods:{previous:{"1":batch.length}},amounts:{previous:{"1":batch.length*2}}}:
 {stock:{"1":batch.length},stockUnavailable:false};
const transient=status=>Object.assign(Error("Temporal"),{status});
const options={pharmacyIds:["1"],periodIds:["previous"],pause:async()=>{}};
for(const count of [10,100,500,800,1000]){
 test(`histórico resistente: ${count} CN, dos secciones y máximo dos solicitudes`,async()=>{
  let active=0,max=0;
  const result=await loadResilientPromotionHistory(cnList(count),async(batch,section)=>{
   assert.ok(batch.length<=100);active++;max=Math.max(max,active);
   await Promise.resolve();active--;
   return sectionData(batch,section);
  },options);
  assert.equal(result.periods.previous["1"],count);
  assert.equal(result.amounts.previous["1"],count*2);
  assert.equal(result.stock["1"],count);
  assert.equal(result.salesStatus.complete,true);
  assert.equal(result.stockStatus.complete,true);
  assert.equal(result.done,true);
  assert.ok(max<=2);
 });
}
test("timeout de un lote de ventas se recupera dividiendo sin volver a consultar stock",async()=>{
 const calls=[],snapshots=[];
 const result=await loadResilientPromotionHistory(cnList(100),async(batch,section)=>{
  calls.push([section,batch.length]);
  if(section==="sales"&&batch.length>25)throw transient(504);
  return sectionData(batch,section);
 },{...options,onProgress:s=>snapshots.push(s)});
 assert.deepEqual(calls.filter(x=>x[0]==="stock"),[["stock",100]]);
 assert.equal(calls.filter(x=>x[0]==="sales").length,7);
 assert.equal(result.periods.previous["1"],100);
 assert.equal(result.stock["1"],100);
 assert.ok(snapshots.some(s=>s.stockStatus.complete&&!s.salesStatus.complete));
});
test("error temporal de conexión se reintenta una sola vez",async()=>{
 let attempts=0;
 const result=await loadResilientPromotionHistory(cnList(20),async(batch,section)=>{
  if(section==="sales"&&attempts++===0)throw transient(503);
  return sectionData(batch,section);
 },options);
 assert.equal(attempts,2);assert.equal(result.salesStatus.complete,true);
});
test("conserva ventas y stock parcial, reintenta solamente bloques pendientes sin duplicar",async()=>{
 const codes=cnList(200);
 const first=await loadResilientPromotionHistory(codes,async(batch,section)=>{
  if(section==="stock"&&batch.includes("000100"))throw transient(503);
  return sectionData(batch,section);
 },options);
 assert.equal(first.salesStatus.complete,true);
 assert.equal(first.periods.previous["1"],200);
 assert.equal(first.stockStatus.failed,100);
 assert.equal(first.stock["1"],100);
 assert.equal(first.stockUnavailable,true);
 assert.deepEqual(first.stockPartialPharmacyIds,["1"]);
 const calls=[];
 const final=await loadResilientPromotionHistory(codes,async(batch,section)=>{
  calls.push([batch.length,section]);return sectionData(batch,section);
 },{...options,resume:first.resume});
 assert.deepEqual(calls,[[100,"stock"]]);
 assert.equal(final.salesStatus.complete,true);
 assert.equal(final.stockStatus.complete,true);
 assert.equal(final.periods.previous["1"],200);
 assert.equal(final.stock["1"],200);
 assert.equal(final.stockUnavailable,false);
});
test("no convierte respuesta inválida en cero ventas ni reintenta error de permisos",async()=>{
 let calls=0;
 const first=await loadResilientPromotionHistory(cnList(10),async(batch,section)=>{
  if(section==="sales"){calls++;throw transient(403);}
  return sectionData(batch,section);
 },options);
 assert.equal(calls,1);assert.equal(first.salesStatus.complete,false);
 assert.equal(first.salesStatus.failed,10);assert.deepEqual(first.periods,{});
 assert.equal(first.stockStatus.complete,true);
 const malformed=await loadResilientPromotionHistory(cnList(10),async(batch,section)=>
  section==="sales"?{periods:{},amounts:{}}:sectionData(batch,section),options);
 assert.equal(malformed.salesStatus.failed,10);assert.deepEqual(malformed.periods,{});
});
test("cancelar selección no inicia lotes adicionales ni publica cifras obsoletas",async()=>{
 const controller=new AbortController();
 let calls=0,progress=0;
 await assert.rejects(loadResilientPromotionHistory(cnList(1000),async(batch,section)=>{
  calls++;controller.abort();return sectionData(batch,section);
 },{...options,signal:controller.signal,onProgress:()=>progress++}),{name:"AbortError"});
 assert.equal(calls,1);
 assert.equal(progress,1);
});

test("la división y el reintento respetan CN anteriores para no repetir claves Farmatic",async()=>{
 const codes=cnList(4),seen=[];
 const first=await loadResilientPromotionHistory(codes,async(batch,section,exclude)=>{
  if(section==="sales"&&batch.length>2)throw transient(504);
  if(section==="sales"){
   seen.push(exclude);
   if(exclude.length)throw transient(503);
  }
  return sectionData(batch,section);
 },{...options,minBatchSize:2});
 assert.deepEqual(seen,[[],codes.slice(0,2),codes.slice(0,2)]);
 const result=await loadResilientPromotionHistory(codes,async(batch,section,exclude)=>{
  assert.deepEqual(exclude,codes.slice(0,2));return sectionData(batch,section);
 },{...options,resume:first.resume,minBatchSize:2});
 assert.equal(result.periods.previous["1"],4);
 assert.equal(result.salesStatus.complete,true);
});
