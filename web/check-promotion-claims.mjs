import {readFileSync} from "node:fs";
import {chromium} from "playwright";
import assert from "node:assert/strict";

const BASE=process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175";
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const errors=[],writes=[],records=[];
const user={email:"gestor@example.invalid",name:"Gestor de prueba",role:"gestor"};
const pharmacy={id:"1",name:"Farmacia de prueba",active:true,sourceCode:"TEST"};
const campaign={id:"PROMO-1",name:"Campaña del catálogo",laboratoryKey:"P:21",laboratory:"Laboratorio maestro",
 start:"2026-12-01",end:"2026-12-31",status:"Activa",type:"descuento_porcentaje",discountPercent:20,
 cns:["123456"],targets:{"1":10},sales:{}};
const autoId="6a2d178e-bcfb-4368-8ee8-d91bd9dab205";
records.push({id:autoId,promotionId:campaign.id,concept:campaign.name,laboratoryKey:campaign.laboratoryKey,
 laboratory:campaign.laboratory,from:campaign.start,to:campaign.end,status:"pendiente",
 amountCents:null,paidCents:0,notes:"",fileName:null,sentOn:null,payments:[],revision:1,updatedAt:new Date().toISOString()});
const ctx={user,role:user.role,client:{slug:"ampedia",name:"Ampedia",schema:"ampedia"},
 clients:[{slug:"ampedia",name:"Ampedia"}],pharmacies:[pharmacy],warehouses:[],
 sections:{dashboard:true,promociones:true,"seguimiento-global":true},
 modules:{dashboard:true,promociones:true},allowedPharmacyIds:[1]};
page.on("pageerror",e=>errors.push(e.message));
await page.route("**/api/**",async route=>{
 const req=route.request(),path=new URL(req.url()).pathname,method=req.method();
 let data={};
 if(path==="/api/auth/me")data={user};
 else if(path==="/api/tenant/context")data=ctx;
 else if(path==="/api/tenant/farmacias")data=[pharmacy];
 else if(path==="/api/tenant/establecimientos")data=[pharmacy];
 else if(path==="/api/tenant/promociones")data={promotions:[campaign],deletedIds:[]};
 else if(path==="/api/tenant/promociones/laboratorios")data={items:[{key:"P:21",name:"Laboratorio maestro"}]};
 else if(path==="/api/ventas/detalle")data={total:1,rows:[{pharmacyId:"1",cn:"123456",
  nationalCode:"123456",articleName:"Artículo de prueba",ticket:"T1",at:"2026-12-10T11:00:00Z",
  quantity:2,pvp:10,gross:20,lineDiscount:0,net:20}]};
 else if(path==="/api/tenant/abonos-laboratorio"&&method==="GET")data={items:records};
 else if(path==="/api/tenant/abonos-laboratorio"&&method==="POST"){
  const meta=req.headers()["x-claim-metadata"]?
   JSON.parse(decodeURIComponent(req.headers()["x-claim-metadata"])):req.postDataJSON();
  writes.push({method,meta});
  const item={...meta,concept:meta.promotionId?campaign.name:meta.concept,laboratory:"Laboratorio maestro",
   fileSize:meta.fileName?req.postDataBuffer().length:null,revision:1,updatedAt:new Date().toISOString()};
  records.unshift(item);data={item};
 }else if(path.startsWith("/api/tenant/abonos-laboratorio/")&&method==="PUT"){
  const meta=req.headers()["x-claim-metadata"]?
   JSON.parse(decodeURIComponent(req.headers()["x-claim-metadata"])):req.postDataJSON();
  writes.push({method,meta});
  const row=records.find(r=>r.id===meta.id);assert.ok(row);
  Object.assign(row,meta,{revision:row.revision+1});data={item:row};
 }
 await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(data)});
});
try {
 await page.goto(BASE+"/promociones/abonos",{waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Seguimiento de abonos"}).waitFor({timeout:20000});
 await page.locator("tbody tr").filter({hasText:"Campaña del catálogo"}).first().waitFor({timeout:15000});
 await page.locator("tbody tr").filter({hasText:campaign.name}).getByRole("button",{name:"Editar"}).waitFor();
 await page.getByRole("button",{name:"Nuevo abono manual"}).click();
 await page.getByLabel("Concepto",{exact:true}).fill("Promo manual");
 const laboratory=page.getByRole("combobox",{name:"Laboratorio de la reclamación"});
 await laboratory.fill("maestro");
 await page.getByRole("option",{name:"Laboratorio maestro"}).click();
 // Una solicitud pendiente de enviar se puede registrar sin fichero ni importe.
 await page.getByRole("button",{name:"Guardar abono"}).click();
 const manual=page.locator("tbody tr").filter({hasText:"Promo manual"}).first();
 await manual.waitFor({timeout:15000});
 assert.equal(writes[0].meta.amountCents,null);
 assert.equal(writes[0].meta.promotionId,null);
 await manual.getByRole("button",{name:"Editar"}).click();
 await page.getByRole("heading",{name:"Editar abono"}).waitFor({timeout:15000});
 await page.getByLabel("Importe a reclamar (€)",{exact:true}).fill("125,50");
 await page.getByLabel("Estado",{exact:true}).selectOption("parcial");
 await page.getByLabel("Importe abonado (€)",{exact:true}).fill("50");
 await page.getByRole("button",{name:"Guardar abono"}).click();
 await page.getByRole("alert").filter({hasText:"Adjunta un justificante"}).waitFor();
 await page.getByLabel("Adjuntar justificante").setInputFiles({
  name:"factura.pdf",mimeType:"application/pdf",buffer:Buffer.from("pdf")});
 await page.getByLabel("Fecha de envío al laboratorio",{exact:true}).fill("2026-12-10");
 await page.getByRole("button",{name:"Guardar abono"}).click();
 await manual.waitFor({timeout:15000});
 assert.equal(writes[1].meta.paidCents,5000);
 assert.equal(writes[1].method,"PUT");
 assert.equal(writes[1].meta.sentOn,"2026-12-10");
 assert.equal(writes[1].meta.fileName,"factura.pdf");

 // La promoción ya tiene un registro guardado: editar, no crear.
 await page.goto(BASE+"/promociones/abonos?promocion=PROMO-1",{waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Editar abono"}).waitFor({timeout:20000});
 await page.waitForFunction(()=>document.querySelector('[aria-label="Laboratorio de la reclamación"]')?.value==="Laboratorio maestro");
 assert.equal(await page.getByLabel("Concepto",{exact:true}).inputValue(),campaign.name);
 await page.getByLabel("Adjuntar justificante").setInputFiles({
  name:"envio.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("excel")});
 assert.equal(await page.getByLabel("Estado",{exact:true}).inputValue(),"reclamado");
 await page.getByLabel("Importe a reclamar (€)",{exact:true}).fill("3,50");
 await page.getByRole("button",{name:"Guardar abono"}).click();
 await page.locator("tbody tr").filter({hasText:campaign.name}).getByRole("button",{name:"Editar"}).waitFor({timeout:15000});
 assert.equal(writes[2].method,"PUT");
 assert.equal(writes[2].meta.id,autoId);
 assert.equal(writes[2].meta.promotionId,"PROMO-1");
 assert.equal(writes[2].meta.amountCents,350);
 assert.equal(writes[2].meta.fileName,"envio.xlsx");
 assert.equal(records.length,2);
 for(const [kind,format,extension] of [["table","Excel","xlsx"],["table","CSV","csv"],["page","PNG","png"]]){
  await page.locator(".fm-export-"+kind).first().click({timeout:8000});
  const download=page.waitForEvent("download",{timeout:20000});
  await page.getByRole("dialog").getByRole("button",{name:format,exact:true}).click();
  const file=await download;
  assert.ok(file.suggestedFilename().endsWith("."+extension));
  assert.equal(await file.failure(),null);
 }
 assert.deepEqual(errors,[]);
 // Verificar la copia imprimible sin abrir el diálogo nativo en CI.
 const fixture=await browser.newPage();
 await fixture.setContent('<main class="main-content"><section class="card fm-insight-panel"><div class="fm-heat-scroll"><div class="fm-heat-grid"></div></div></section></main>');
 await fixture.addScriptTag({type:"module",content:readFileSync(new URL("./src/reportFiles.js",import.meta.url),"utf8")+"\nwindow.testDeliver=deliver;"});
 await fixture.waitForFunction(()=>window.testDeliver!==undefined);
 for(const whole of [false,true]){
  const html=await fixture.evaluate(async whole=>{
   const grid=document.querySelector(".fm-heat-grid");
   grid.innerHTML=Array.from({length:8},(_,i)=>"<div>"+Array.from({length:25},(_,j)=>'<div style="background-color:green">'+i+"-"+j+"</div>").join("")+"</div>").join("");
   const append=document.body.append.bind(document.body);
   let html;
   document.body.append=frame=>{append(frame);frame.contentWindow.print=()=>{html=frame.contentDocument.documentElement.outerHTML;};};
   await window.testDeliver({target:document.querySelector(whole?"main":"section"),scope:{client:"Test"},name:"Mapa",format:"PDF",page:whole});
   document.body.append=append;
   return html;
  },whole);
  const preview=await browser.newPage();
  await preview.setContent(html);
  await preview.emulateMedia({media:"print"});
  assert.equal(await preview.locator("td").count(),200);
  assert.equal(await preview.locator("td").last().innerText(),"7-24");
  assert.ok(await preview.locator("td").last().isVisible());
  assert.ok((await preview.pdf({preferCSSPageSize:true})).length>1000);
  await preview.close();
 }
 await fixture.close();
 console.log("ABONOS_MOVIL_OK: manual pendiente, pago parcial, promoción automática con justificante");
}catch(error){console.error("Pantalla:",(await page.locator("body").innerText()).slice(0,4000),"Errores:",errors);throw error;}finally{await browser.close();}

