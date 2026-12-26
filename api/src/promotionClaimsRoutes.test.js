import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {setupPromotionClaims} from "./promotionClaims.js";

const ROOT="/api/tenant/abonos-laboratorio",id="4a2d178e-bcfb-4368-8ee8-d91bd9dab205";
const metadata={id,concept:"Promoción externa",laboratoryKey:"P:21",amountCents:12500,paidCents:0,
 status:"pendiente",notes:"Reclamación",from:"2026-12-01",to:"2026-12-31"};

test("alta, modificación, justificante, separación por cliente y permisos",async t=>{
 const app=express(),records=new Map(),labReads=[];
 app.use(express.json({limit:"1mb"}));
 const pool={async query(sql,v){
  if(sql.startsWith("SELECT id FROM farmetrica.abonos_laboratorio"))return {rows:[...records.values()].filter(r=>r.slug===v[0]&&r.row.promotionId===v[1]).map(r=>({id:r.row.id}))};
  if(sql.includes(".fm_promociones"))return {rows:v[0]==="P1"?[{documento:{name:"Campaña del catálogo",status:"Activa",targets:{"1":10}}}]:[]};
  if(sql.startsWith("INSERT INTO farmetrica.abonos_laboratorio")){
   const k=v[0]+v[1];if(records.has(k))return {rows:[]};
   const row={id:v[1],promotionId:v[2],concept:v[3],laboratoryKey:v[4],laboratory:v[5],
    from:v[6],to:v[7],amountCents:v[8],paidCents:v[9],status:v[10],notes:v[11],fileName:v[12],fileSize:v[13]?.length??null,revision:1,sentOn:v[15],payments:JSON.parse(v[16])};
   records.set(k,{row,bytes:v[13],slug:v[0]});return {rows:[row]};
  }
  if(sql.startsWith("UPDATE farmetrica.abonos_laboratorio")){
   const entry=records.get(v[0]+v[1]);if(!entry||entry.row.revision!==v[14])return {rows:[]};
   if(v[12]){entry.bytes=v[12];entry.row.fileName=v[11];entry.row.fileSize=v[12].length;}
   Object.assign(entry.row,{concept:v[2],laboratoryKey:v[3],laboratory:v[4],from:v[5],to:v[6],amountCents:v[7],
    paidCents:v[8],status:v[9],notes:v[10],revision:v[14]+1,sentOn:v[15]??entry.row.sentOn,payments:v[16]?JSON.parse(v[16]):entry.row.payments});
   return {rows:[entry.row]};
  }
  if(sql.includes("SELECT archivo_nombre,archivo")) {
   const r=records.get(v[0]+v[1]);return {rows:r?[{archivo_nombre:r.row.fileName,archivo:r.bytes}]:[]};
  }
  if(sql.includes("FROM farmetrica.abonos_laboratorio")){
   const rows=[...records.values()].filter(r=>r.slug===v[0]&&(!v[1]||r.row.id===v[1])).map(r=>r.row);
   return {rows};
  }
  throw Error("Unexpected SQL "+sql);
 }};
 setupPromotionClaims(app,pool,{requireTenantModule:module=>[(req,res,next)=>{
  assert.equal(module,"promociones");
  const slug=req.get("x-test-client")||"clienta";
  req.context={role:req.get("x-test-role")||"gestor",client:{slug,schema:slug,demo:req.get("x-test-demo")==="yes"},
   sections:{"seguimiento-global":req.get("x-test-section")!=="no"},allowedPharmacyIds:[1],warehouses:[],
   profilePermissions:req.get("x-test-profile")==="read"?{promociones:["ver"]}:null};
  req.user={email:"gestor@example.test"};next();
 }],readLaboratoryOptions:async(_pool,ctx)=>{labReads.push(ctx.client.slug);return [{key:"P:21",name:"Laboratorio maestro"}]}});
 app.use((err,req,res,next)=>res.status(500).json({error:err.message}));
 const server=app.listen(0,"127.0.0.1");
 await new Promise(resolve=>server.once("listening",resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const linkedId="6a2d178e-bcfb-4368-8ee8-d91bd9dab205";
 records.set("clienta"+linkedId,{slug:"clienta",bytes:null,row:{id:linkedId,promotionId:"P1",
  concept:"Campaña del catálogo",laboratoryKey:"P:21",laboratory:"Laboratorio maestro",
  amountCents:null,paidCents:0,status:"pendiente",fileName:null,notes:"",payments:[],revision:1}});
 const url="http://127.0.0.1:"+server.address().port+ROOT;
 const call=(suffix="",init={})=>fetch(url+suffix,init);
 const create=(data,headers={})=>call("",{method:"POST",headers:{"Content-Type":"application/octet-stream",
  "X-Claim-Metadata":encodeURIComponent(JSON.stringify({...data,fileName:"factura.pdf"})),...headers},body:Buffer.from("pdf")});
 let response=await create(metadata);
 assert.equal(response.status,201);const {item}=await response.json();
 assert.equal(item.laboratory,"Laboratorio maestro");assert.equal(item.promotionId,null);
 assert.deepEqual(labReads,["clienta"]);
 response=await create(metadata);assert.equal(response.status,409);
 response=await call("",{headers:{"X-Test-Client":"clientb"}});
 assert.deepEqual((await response.json()).items,[]);
 response=await call("/"+id+"/justificante",{headers:{"X-Test-Client":"clientb"}});
 assert.equal(response.status,404);
 response=await call("/"+id+"/justificante");assert.equal(response.status,200);assert.equal(await response.text(),"pdf");
 response=await call("/"+id+"/justificante",{headers:{"X-Test-Profile":"read"}});assert.equal(response.status,403);
 response=await call("",{headers:{"X-Test-Role":"farmacia"}});assert.equal(response.status,403);
 response=await call("",{headers:{"X-Test-Section":"no"}});assert.equal(response.status,403);
 response=await create({...metadata,id:"5a2d178e-bcfb-4368-8ee8-d91bd9dab205"},{ "X-Test-Profile":"read"});assert.equal(response.status,403);
 response=await create({...metadata,id:"5a2d178e-bcfb-4368-8ee8-d91bd9dab205",promotionId:"P1",concept:"No confiar en cliente"});
 assert.equal(response.status,409);
 response=await call("/"+linkedId+"/justificante");assert.equal(response.status,404);
 response=await call("");assert.ok((await response.json()).items.some(r=>r.id===linkedId&&r.amountCents===null));
 const send={...metadata,id:linkedId,promotionId:"P1",revision:1,amountCents:null,status:"reclamado",sentOn:"2026-12-10"};
 response=await call("/"+linkedId,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(send)});
 assert.equal(response.status,400);
 response=await call("/"+linkedId,{method:"PUT",headers:{"Content-Type":"application/octet-stream",
  "X-Claim-Metadata":encodeURIComponent(JSON.stringify({...send,fileName:"envio.pdf"}))},body:Buffer.from("envio")});
 assert.equal(response.status,200);assert.equal((await response.json()).item.fileName,"envio.pdf");
 response=await call("/"+linkedId+"/justificante");assert.equal(await response.text(),"envio");
 response=await call("/"+linkedId,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({...send,revision:2,amountCents:12500,paidCents:12500,status:"abonado"})});
 assert.equal(response.status,200);
 const paid=await response.json();assert.equal(paid.item.paidCents,12500);assert.equal(paid.item.concept,"Campaña del catálogo");
 response=await call("/"+id,{method:"PUT",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({...metadata,revision:1,status:"parcial",paidCents:5000,sentOn:"2026-12-10",payments:[{date:"2026-12-15",method:"cuenta",amountCents:5000}]})});
 assert.equal(response.status,200);assert.equal((await response.json()).item.paidCents,5000);
 response=await call("/"+id,{method:"PUT",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({...metadata,revision:1,status:"abonado",paidCents:12500,sentOn:"2026-12-10",payments:[{date:"2026-12-15",method:"cuenta",amountCents:5000},{date:"2026-12-16",method:"producto",amountCents:7500}]})});
 assert.equal(response.status,409);
 response=await call("/"+id,{method:"PUT",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({...metadata,revision:2,status:"abonado",paidCents:12500,sentOn:"2026-12-10",payments:[{date:"2026-12-15",method:"cuenta",amountCents:5000},{date:"2026-12-16",method:"producto",amountCents:7500}]})});
 assert.equal(response.status,200);assert.equal((await response.json()).item.payments.length,2);
 response=await call("",{method:"POST",headers:{"Content-Type":"application/json"},
  body:JSON.stringify({...metadata,id:"8a2d178e-bcfb-4368-8ee8-d91bd9dab205",amountCents:null})});
 assert.equal(response.status,201);assert.equal((await response.json()).item.fileName,null);
 response=await create({...metadata,id:"6a2d178e-bcfb-4368-8ee8-d91bd9dab205",promotionId:"P1"});
 assert.equal(response.status,409);
});

