// UI smoke aislado: comprueba que un error de ventas no borra el stock y
// que reintentar recupera sólo el bloque que falta.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(new URL("../../web/package.json",import.meta.url))("playwright");
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({viewport:{width:1200,height:850}});
const user={email:"qa.promo@example.invalid",name:"QA",role:"superadministrador"};
const pharmacy={id:"1",name:"Farmacia Centro",sourceCode:"ABA",active:true};
let failSales=true,salesCalls=0,stockCalls=0;
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
await page.route("**/api/**",async route=>{
 const path=new URL(route.request().url()).pathname;
 let body={},status=200;
 if(path==="/api/auth/me")body={user};
 else if(path==="/api/tenant/context")body={user,
  client:{slug:"ampedia",name:"Ampedia",schema:"ampedia"},
  clients:[{slug:"ampedia",name:"Ampedia"}],role:"superadministrador",
  modules:{promociones:true},sections:{promociones:true,"promociones-objetivos":true},pharmacies:[pharmacy],allowedPharmacyIds:[1]};
 else if(path==="/api/tenant/farmacias")body=[pharmacy];
 else if(path==="/api/tenant/promociones")body={promotions:[],deletedIds:[]};
 else if(path==="/api/ventas/objetivos/buscar")body={
  products:(route.request().postDataJSON().cns||[]).map(cn=>({cn,description:"Artículo de prueba "+cn})),hasMore:false};
 else if(path==="/api/ventas/objetivos/historico"){
  const request=route.request().postDataJSON();
  if(request.section==="stock"){stockCalls++;body={stock:{"1":8},stockUnavailable:false};}
  else if(request.section==="sales"){
   salesCalls++;
   if(failSales){status=503;body={error:"Consulta temporalmente ocupada",code:"PROMOTION_TEMPORARY"};}
   else body={periods:Object.fromEntries(request.periods.map(p=>[p.id,{"1":14}])),
    amounts:Object.fromEntries(request.periods.map(p=>[p.id,{"1":100}]))};
  }
 }else if(path==="/api/ventas/detalle")body={lines:[],total:0,items:[],rows:[]};
 await route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)});
});
try{
 await page.goto("http://127.0.0.1:4175/promociones/nueva",{waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Simulador de ventas y objetivos"}).waitFor({timeout:15000});
 await page.getByRole("tab",{name:"Pegar lista de CN"}).click();
 await page.getByLabel("Pegar códigos nacionales").fill("123456");
 await page.getByRole("button",{name:"Añadir CN"}).click();
 const table=page.locator(".fm-objectives-unified-table");
 const retry=page.getByRole("button",{name:"Reintentar pendientes"});
 await retry.waitFor({timeout:15000});
 assert.equal(stockCalls,1);
 assert.equal(salesCalls,2);
 assert.equal(await table.getByText("8",{exact:true}).count(),1);
 assert.equal(await table.getByText("14",{exact:true}).count(),0);
 const create=page.getByRole("button",{name:"Crear promoción con esta propuesta"});
 assert.equal(await create.isDisabled(),true);
 failSales=false;
 await retry.click();
 await table.getByText("14",{exact:true}).first().waitFor({timeout:15000});
 await page.waitForFunction(()=>!document.querySelector(".fm-objectives-create button")?.disabled);
 assert.equal(stockCalls,1,"No repetir el stock confirmado");
 assert.equal(salesCalls,3);
 assert.equal(await table.getByText("8",{exact:true}).count(),1);
 assert.equal(await retry.count(),0);
 assert.equal(await create.isEnabled(),true);
 assert.deepEqual(errors,[]);
 console.log("PROMOTION_HISTORY_RECOVERY_UI_OK");
}finally{await browser.close();}
