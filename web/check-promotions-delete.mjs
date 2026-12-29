import {chromium} from "playwright";
import assert from "node:assert/strict";

const BASE=process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175";
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({viewport:{width:1270,height:820}});
const user={email:"qa@example.com",name:"QA",role:"superadministrador"};
const pharmacy={id:"1",name:"Abadía",sourceCode:"ABA",databaseCode:"ABA",active:true};
let role="superadministrador",deleted=false,deleteRequests=0;
const promo={id:"XABC1234",name:"Oferta con objetivos",subtitle:"Laboratorio",
 status:"Activa",cns:["123456"],targets:{"1":10},start:"2026-10-01",
 end:"2026-10-31",sales:{},type:"tres_por_dos"};
const archived={...promo,id:"XDEF2345",name:"Campaña archivada",
 status:"Finalizada",start:"2026-09-01",end:"2026-09-30"};
const errors=[];
page.on("pageerror",err=>errors.push(err.message));
await page.route("**/api/**",async route=>{
 const url=new URL(route.request().url()),path=url.pathname,method=route.request().method();
 let body={};
 if(path==="/api/auth/me")body={user:{...user,role}};
 else if(path==="/api/tenant/context")body={sections:{promociones:true,"seguimiento-global":true},
  user:{...user,role},client:{slug:"ampedia",name:"Ampedia",schema:"ampedia"},
  clients:[{slug:"ampedia",name:"Ampedia"}],role,
  modules:{promociones:true,dashboard:true},pharmacies:[pharmacy],allowedPharmacyIds:[1]
 };
 else if(path==="/api/tenant/farmacias")body=[pharmacy];
 else if(path==="/api/tenant/promociones")body={
  promotions:deleted?[archived]:[promo,archived],
  deletedIds:deleted?[promo.id]:[]
 };
 else if(path==="/api/tenant/promociones/"+promo.id&&method==="DELETE"){
  deleteRequests++;deleted=true;body={id:promo.id,deleted:true};
 }else if(path==="/api/tenant/promociones")body={promotions:[promo,archived]};
 else if(path==="/api/ventas/seguimiento")body={sales:{}};
 await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(body)});
});
try{
 await page.goto(BASE+"/promociones",{waitUntil:"domcontentloaded"});
 // Por defecto el listado muestra el mes actual. Para comprobar que se
 // mantienen campañas archivadas de otros meses, abrir el histórico.
 await page.getByRole("button",{name:"Ver todos los meses"}).click();
  await page.getByRole("combobox",{name:"Estado"}).selectOption("Todos");
 const del=page.getByRole("button",{name:"Eliminar Oferta con objetivos"});
 await del.waitFor({state:"visible",timeout:14000});
 await page.locator(".pill-finalizada").first().waitFor({state:"visible",timeout:10000});
 // Comprobar tamaño y separación visual de la selección, sin alterar la operación.
 const selectAll=page.getByRole("checkbox",{name:"Seleccionar todas las promociones filtradas"});
 const rowCheck=page.getByRole("checkbox",{name:"Seleccionar Oferta con objetivos"});
 await selectAll.waitFor({state:"visible"});
 for(const checkbox of [selectAll,rowCheck]){
  const size=await checkbox.evaluate(el=>({
   width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height
  }));
  assert.ok(size.width>=20&&size.height>=20,"Checkbox de promociones demasiado pequeño: "+JSON.stringify(size));
 }
 await selectAll.check();
 const bulk=page.locator(".fm-promotions-bulk-actions");
 await bulk.getByRole("button",{name:"Eliminar seleccionadas"}).waitFor({state:"visible"});
 await page.setViewportSize({width:375,height:812});
 const layout=await bulk.evaluate(el=>{
  const style=getComputedStyle(el),buttons=[...el.querySelectorAll("button")];
  return {gap:parseFloat(style.rowGap),buttons:buttons.map(b=>{
   const r=b.getBoundingClientRect();
   return {text:b.textContent.trim(),left:r.left,right:r.right,width:r.width,
    scrollWidth:b.scrollWidth,clientWidth:b.clientWidth};
  })};
 });
 assert.ok(layout.gap>=8,"Las acciones múltiples necesitan espacio vertical: "+JSON.stringify(layout));
 assert.ok(layout.buttons.every(b=>b.left>=0&&b.right<=375&&b.scrollWidth<=b.clientWidth+2),
  "Los botones de acciones múltiples deben caber en el móvil: "+JSON.stringify(layout));
 await selectAll.uncheck();
 await page.setViewportSize({width:1270,height:820});
 // Cancelar no envía una operación destructiva.
 page.once("dialog",dialog=>dialog.dismiss());
 await del.click();
 assert.equal(deleteRequests,0);
 assert.equal(await del.count(),1);
 // Confirmación y borrado persistido en servidor.
 page.once("dialog",dialog=>{
  assert.match(dialog.message(),/Oferta con objetivos/);
  assert.match(dialog.message(),/No se puede deshacer/);
  return dialog.accept();
 });
 await del.click();
 await page.waitForFunction(()=>document.body.textContent.includes("Promoción eliminada"),null,{timeout:9000});
 assert.equal(deleteRequests,1);
 assert.equal(await del.count(),0);
 // Al recargar no reaparece ni la copia anterior.
 await page.reload({waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Promociones",exact:true}).waitFor();
 await page.getByRole("button",{name:"Ver todos los meses"}).click();
  await page.getByRole("combobox",{name:"Estado"}).selectOption("Todos");
 await page.getByText("Campaña archivada").first().waitFor();
 assert.equal(await page.getByRole("button",{name:"Eliminar Oferta con objetivos"}).count(),0);
 assert.deepEqual(errors,[]);
 console.log("OK: eliminar promociones cancela o confirma, persiste y no reaparece");
}finally{await browser.close();}
