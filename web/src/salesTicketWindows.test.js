import test from "node:test";
import assert from "node:assert/strict";
import {salesTicketWindows,mergeSalesTicketCounts,mapTicketWindows,employeeCategoryWindows} from "./salesTicketWindows.js";
test("periodos cortos: una sola consulta",()=>{
 assert.deepEqual(salesTicketWindows("2025-11-12","2026-11-12"),
  [{from:"2025-11-12",to:"2026-11-12"}]);
});
test("24 meses: subconsultas anuales continuas sin solapamiento",()=>{
 assert.deepEqual(salesTicketWindows("2024-12-01","2026-11-12"),[
  {from:"2024-12-01",to:"2024-12-31"},
  {from:"2025-01-01",to:"2025-12-31"},
  {from:"2026-01-01",to:"2026-11-12"}]);
});
test("combina tickets sin duplicar farmacias ni cambiar el total",()=>{
 const combined=mergeSalesTicketCounts([
  {tickets:7,pharmacies:[{id:"1",name:"Uno",tickets:5},{id:"2",name:"Dos",tickets:2}]},
  {tickets:12,pharmacies:[{id:"1",name:"Uno",tickets:7},{id:"2",name:"Dos",tickets:5}]}
 ]);
 assert.deepEqual(combined,{tickets:19,pharmacies:[
  {id:"1",name:"Uno",tickets:12},{id:"2",name:"Dos",tickets:7}]});
});
test("limita consultas simultáneas y conserva el orden",async()=>{
 const windows=[0,1,2,3,4,5];let running=0,max=0;
 const result=await mapTicketWindows(windows,async n=>{
  running++;max=Math.max(max,running);
  await new Promise(resolve=>setTimeout(resolve,1));
  running--;return n*2;
 });
 assert.deepEqual(result,[0,2,4,6,8,10]);
 assert.equal(max,2);
});

test("un error en un tramo detiene trabajos nuevos y no publica progreso tardío",async()=>{
 const progress=[],started=[];
 await assert.rejects(mapTicketWindows([0,1,2,3],async n=>{
  started.push(n);
  if(n===0)throw Error("falló tramo");
  await new Promise(resolve=>setTimeout(resolve,12));
  return n;
 },{onProgress:(done,total)=>progress.push([done,total])}),/falló tramo/);
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.deepEqual(started,[0,1]);
 assert.deepEqual(progress,[]);
});

test("Las categorías dividen los períodos largos en tramos de dos meses naturales",()=>{
 assert.deepEqual(employeeCategoryWindows("2025-11-15","2026-03-08"),[
  {from:"2025-11-15",to:"2025-12-31"},
  {from:"2026-01-01",to:"2026-02-28"},
  {from:"2026-03-01",to:"2026-03-08"}
 ]);
 assert.deepEqual(employeeCategoryWindows("2024-02-01","2024-02-29"),[{from:"2024-02-01",to:"2024-02-29"}]);
});
