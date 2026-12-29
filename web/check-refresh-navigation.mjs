// Regresión: la recarga/F5 mantiene la ruta SPA mientras la sesión se resuelve.
// Simula el caso donde el superadministrador aún no tiene su user cargado
// cuando el contexto llega desde la API, y los módulos del cliente son limitados.
import {chromium} from "playwright";
import assert from "node:assert/strict";

const BASE=process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175";
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const context=await browser.newContext({viewport:{width:1280,height:850}});
const page=await context.newPage();
page.on("pageerror",e=>console.error("ERROR página restauración:",e.stack||e.message));
page.on("console",m=>{if(m.type()==="error")console.error("Consola navegador:",m.text())});
let role="superadministrador";
const pharmacies=[{id:"1",name:"Farmacia de prueba",active:true,sourceCode:"ABA"}];
const modules={promociones:true,dashboard:false,ventas:false,stock:false,compras:false};
await page.route("**/api/**",async route=>{
 const url=new URL(route.request().url()),path=url.pathname;
 const user={email:"qa@example.com",name:"Test",role};
 let result={};
 if(path==="/api/auth/me")result={user};
 else if(path==="/api/tenant/context")
  result={user,client:{slug:"ampedia",name:"Ampedia",schema:"ampedia"},
    clients:[{slug:"ampedia",name:"Ampedia"}],pharmacies,role,modules,
    sections:{promociones:true,"seguimiento-global":true}};
 else if(path==="/api/tenant/promociones"){
  // Mantener sin resolver la recuperación de campañas para destapar el fallo
  // anterior: tenantContext se ponía antes que sessionUser.
  await new Promise(resolve=>setTimeout(resolve,650));
  result={promotions:[]};
 }else if(path==="/api/analytics/ventas")result={
  monthly:[],series:[],granularity:"month",products:[],totalProducts:0,totalArticles:0};
 else if(path==="/api/analytics/ventas/totales")result={
  monthly:[],series:[],granularity:"month",kpis:{ventas:0,unidades:0}};
 else if(path==="/api/analytics/ventas/detalle")result={
  products:[],hasMore:false,page:1};
 else if(path==="/api/analytics/ventas/recuento")result={
  totalProducts:0,totalArticles:0};
 else if(path==="/api/analytics/ventas/familias")result={families:[]};
 else if(path==="/api/tenant/farmacias")result=pharmacies;
 await route.fulfill({status:200,contentType:"application/json",
  headers:{"cache-control":"no-store"},body:JSON.stringify(result)});
});
async function assertRoute(route,title){
 await page.goto(BASE+route,{waitUntil:"domcontentloaded"});
 await page.waitForTimeout(200);
 assert.equal(new URL(page.url()).pathname,route,"La ruta no puede cambiar mientras se carga el usuario");
 try{
  await page.getByRole("heading",{name:title,exact:true}).first().waitFor({state:"visible",timeout:10000});
 }catch(e){
  const state=await page.evaluate(()=>({
    pathname:location.pathname,headings:[...document.querySelectorAll("h1,h2")].map(x=>x.textContent),
    text:document.querySelector("main")?.innerText?.slice(0,380),
    nav:document.querySelector("nav")?.innerText?.slice(0,240),
    body:document.body?.innerText?.slice(0,450),html:document.body?.innerHTML?.slice(0,420)
  })).catch(()=>({}));
  console.error("Estado de ruta F5:",JSON.stringify(state));
  throw e;
 }
 assert.equal(new URL(page.url()).pathname,route,"La ruta debe mantenerse tras autenticar");
 await page.reload({waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:title,exact:true}).first().waitFor({state:"visible",timeout:10000});
 assert.equal(new URL(page.url()).pathname,route,"F5 debe mantener "+route);
}
try{
 await assertRoute("/ventas","Ventas");
 await assertRoute("/dashboard","Inicio");
 await assertRoute("/compras","Compras");
 // Simular una pantalla muy larga para comprobar el scroll real del documento.
 // La navegación SPA debe llevar arriba aunque el usuario estuviera al final.
 // Ejecutar scroll y clic dentro del mismo evento para que una actualización
 // asíncrona del contenido no refluya la página entre la precondición y el clic.
 const start=await page.evaluate(()=>{
  const main=document.querySelector(".main-content");
  main.style.minHeight="3200px";
  document.body.style.minHeight="3200px";
  void main.getBoundingClientRect().height;
  window.scrollTo({top:1050,left:0,behavior:"instant"});
  const scrollY=window.scrollY;
  const link=[...document.querySelectorAll('nav[aria-label="Módulos"] button.side-link')]
   .find(button=>button.getAttribute("aria-label")==="Facturación global");
  if(!link)throw Error("No se encontró Ventas en el menú");
  link.click();
  return scrollY;
 });
 assert.ok(start>900,"Precondición: desplazamiento real antes de pulsar Ventas");
 await page.waitForURL("**/ventas",{timeout:8000});
 await page.waitForFunction(()=>window.scrollY===0,null,{timeout:4000});
 // Probar Atrás y Adelante manteniendo la posición hasta el instante
 // de navegación; scrollRestoration='manual' evita saltos a una ruta anterior.
 const beforeBack=await page.evaluate(()=>{
  window.scrollTo({top:900,behavior:"instant"});
  const before=window.scrollY;
  window.history.back();
  return before;
 });
 assert.ok(beforeBack>800,"Precondición: scroll real antes de Atrás");
 await page.waitForURL("**/compras",{timeout:8000});
 await page.waitForFunction(()=>window.scrollY===0,null,{timeout:4000});
 const beforeForward=await page.evaluate(()=>{
  window.scrollTo({top:850,behavior:"instant"});
  const before=window.scrollY;
  window.history.forward();
  return before;
 });
 assert.ok(beforeForward>750,"Precondición: scroll real antes de Adelante");
 await page.waitForURL("**/ventas",{timeout:8000});
 await page.waitForFunction(()=>window.scrollY===0,null,{timeout:4000});
 // A diferencia del caso temporal, un módulo REALMENTE no autorizado sí redirige.
 role="farmacia";
 await page.goto(BASE+"/ventas",{waitUntil:"domcontentloaded"});
 await page.waitForURL("**/promociones",{timeout:12000});
 assert.equal(new URL(page.url()).pathname,"/promociones");
 console.log("OK: F5 y navegación atrás/adelante conservan la ruta; permisos se validan al terminar login");
}finally{await context.close();await browser.close();}
