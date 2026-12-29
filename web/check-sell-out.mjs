import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
try{
 const page=await browser.newPage({viewport:{width:1360,height:900}});
 const user={role:"superadministrador",name:"Prueba",email:"prueba@example.invalid"};
 const client={slug:"ampedia",name:"Prueba",schema:"ampedia"};
 const pharmacies=[{id:"1",name:"Centro",sourceCode:"ABA",active:true}];
 const context={user,role:user.role,client,clients:[client],pharmacies,sections:{ventas:true},modules:{ventas:true}};
 const parts=[];let calls=0;
 await page.route("**/api/**",async route=>{
  const {pathname,searchParams:q}=new URL(route.request().url());
  let json={};
  if(pathname==="/api/auth/me")json={user};
  if(pathname==="/api/tenant/context")json=context;
  if(pathname==="/api/tenant/farmacias")json=pharmacies;
  if(pathname.endsWith("/sell-out")){
   calls++;parts.push(q.get("parte"));
   const row={p:0,site:"ABA",units:2,net:17,gross:20,farmatic:9,cost:0};
   json=[
    {...row,mon:q.get("desde").slice(0,7)},
    {...row,p:1,mon:q.get("base").slice(0,7),units:1,net:10,gross:12},
    {p:null,brand:"Marca A",lab:"Laboratorio A"},{...row,lab:"Laboratorio A"},{...row,brand:"Marca A"},{...row,product:"123456",name:"Producto A"}];
   if(q.get("parte")==="resumen")json=json.filter(r=>r.mon);
   if(q.get("parte")==="productos")json=json.filter(r=>!r.mon);
  }
  await route.fulfill({json});
 });
 await page.goto((process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175")+"/ventas-sell-out");
 const tables=page.locator(".sell-matrix");
 await tables.nth(2).waitFor({timeout:15000});
 await page.locator(".fm-so-rank-row").first().waitFor();
 assert.deepEqual(parts.sort(),["productos","resumen"]);
 const headings=["Unidades","PVP con descuento","PVP sin descuento"];
 assert.deepEqual(await tables.locator("h3").allTextContents(),headings);
 assert.equal(await page.getByText(/Criterio de importe|Importe neto Farmatic|Todos los indicadores/).count(),0);
 for(const [i,n] of [2,17,20].entries()){
  const table=tables.nth(i);
  assert.ok((await table.locator("tfoot").innerText()).includes(String(n)));
  await table.getByRole("button",{name:/Exportar puntos de venta/}).click();
  const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"CSV",exact:true}).click()]);
  const csv=await readFile(await download.path(),"utf8");
  assert.ok(csv.includes(headings[i])&&csv.includes('"'+n+'"'));
 }
 const before=calls;
 await page.locator(".fm-sell-out .fm-demo-kpi").first().click();
 for(const mode of ["Por laboratorio","Por marca","Por mes"]){
  await page.getByRole("button",{name:mode,exact:true}).click();
  assert.deepEqual(await tables.locator("h3").allTextContents(),headings);
 }
 await page.setViewportSize({width:390,height:844});
 assert.equal(await tables.count(),3);
 assert.equal(calls,before);
 await page.locator('select:has(option[value="full"])').selectOption("custom");
 await page.locator(".fm-sell-out input[type=date]").last().fill("2025-07-01");
 await page.locator(".fm-sell-out input[type=date]").nth(-2).fill("2025-01-01");
 await page.waitForFunction(()=>document.body.innerText.includes("01/07/2025"));
 await page.locator(".fm-so-rank-row").first().waitFor();
 assert.equal(parts.filter(v=>v==="productos").length,1);
 assert.ok(parts.filter(v=>v==="resumen").length>1);
 console.log("Sell Out OK · tres tablas, CSV y desglose sin consultas adicionales");
}finally{await browser.close()}
