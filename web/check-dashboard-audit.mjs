// Regresión de Inicio, filtros entre informes y carga progresiva.
// Simula la autenticación pero usa los contratos HTTP de las consultas reales.
import {chromium} from "playwright";
import assert from "node:assert/strict";
const BASE=process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175";
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({viewport:{width:1100,height:820}});
const user={email:"auditoria@example.invalid",role:"superadministrador",name:"Auditoría funcional"};
const pharmacies=[
 {id:"1",name:"Farmacia Centro",sourceCode:"ABA",databaseCode:"ABA",active:true},
 {id:"2",name:"Farmacia Europa",sourceCode:"EUR",databaseCode:"EUR",active:true}
];
const modules=Object.fromEntries(["dashboard","ventas","compras","stock","proveedores","genericos",
 "reposicion","rentabilidad","acciones","informes","promociones"].map(x=>[x,true]));
const context={user,clients:[{slug:"ampedia",name:"Ampedia"}],
 client:{slug:"ampedia",name:"Ampedia",schema:"ampedia",analysisMonths:12},
 role:"superadministrador",pharmacies,modules};
const requests=[],pageErrors=[];
let priced=100;
page.on("pageerror",e=>pageErrors.push(e.message));
await page.route("**/api/**",async route=>{
 const url=new URL(route.request().url()),p=url.pathname;
 requests.push({path:p,query:Object.fromEntries(url.searchParams.entries())});
 const count=Number(url.searchParams.get("farmacias")?.split(",").filter(Boolean).length||2);
 let body={};
 if(p==="/api/auth/me")body={user};
 else if(p==="/api/operativa"&&url.searchParams.get("resumen")==="1")body={items:[{tipo:"ahorro_verificado",importe:"53.5",cantidad:2}]};
 else if(p==="/api/tenant/context")body={sections:{dashboard:true},...context};
 else if(p==="/api/tenant/promociones")body={promotions:[]};
 else if(p==="/api/tenant/farmacias")body=pharmacies;
 else if(p==="/api/analytics/dashboard/consolidados")body={
  available:true,cachedMonths:36,liveCurrentMonth:true,
  sales:{granularity:"month",from:url.searchParams.get("desde"),to:url.searchParams.get("hasta"),
   sites:[{id:1,ventas:url.searchParams.has("soloVentas")?1000000:2000000,compras:1000000,unidades:1543,hasSales:true},
    {id:2,ventas:2046412.26,compras:1696250.36,unidades:1543,hasSales:true}],
   monthly:[{month:"2026-10",ventas:4046412.26,unidades:1543*count}],
   series:[{bucket:"2026-10",ventas:4046412.26,unidades:1543*count}],
   kpis:{ventas:url.searchParams.has("soloVentas")?3046412.26:4046412.26,unidades:1543*count},
   costBasis:{products:100,priced,coveredSales:4046412.26,margin:825000}},
  purchases:{available:true,hasAmounts:true,hasArticleLines:true,
   sourceRows:1304,amountRows:1304,amountCoveragePct:100,
   kpis:{compras:2696250.36,unidadesCompradas:9823*count,
    recepciones:120,lineasCompra:1304,proveedores:null},
   monthly:[{month:"2026-10",compras:2696250.36,recepciones:120}]}
 };
 else if(p==="/api/analytics/ventas/totales")body={
  granularity:url.searchParams.get("granularidad")||"month",
  monthly:[{month:"2026-10",ventas:4046412.26/count*count,unidades:1543*count}],
  series:[{bucket:"2026-10",ventas:4046412.26,unidades:1543*count}],
  kpis:{ventas:4046412.26,unidades:1543*count},
  costBasis:{products:100,priced:100,coveredSales:4046412.26,margin:825000}
 };
 else if(p==="/api/analytics/dashboard/compras"||p==="/api/analytics/compras/resumen")body={
  available:true,kpis:{compras:2696250.36,unidadesCompradas:9823*count,
   recepciones:120,lineasCompra:1304,proveedores:12},
  monthly:[{month:"2026-10",compras:2696250.36,recepciones:120}],
  sourceRows:1304,amountRows:1304,hasAmounts:true,amountCoveragePct:100,hasArticleLines:true
 };
 else if(p==="/api/analytics/reportes")body={
  available:true,monthly:[],kpis:{},salesRows:[],buyRows:[],supplierRows:[],
  stockRows:[],replenishmentRows:[],profitRows:[],actions:[],availability:{}
 };
 else if(p==="/api/analytics/ventas/recuento")body={totalProducts:5,totalArticles:4};
 else if(p==="/api/analytics/ventas/detalle")body={products:[],hasMore:false,totalFiltered:0};
 else if(p==="/api/analytics/ventas/familias")body={families:[]};
 else if(p==="/api/analytics/compras/estado")body={hasPurchases:true,pharmacies:[]};
 else if(p==="/api/analytics/ventas/panorama")body={
  familias:{families:[],totalSales:469.12,totalUnits:5,coveragePct:0},
  actividad:{
   horarios:{cells:[
    {weekday:1,hour:9,sales:123.45,lines:2},{weekday:5,hour:12,sales:345.67,lines:3}
   ],total:469.12},
   vendedores:{sellers:[{name:"Vendedor prueba",pharmacyId:"1",sales:469.12,units:5}],
    total:469.12}
  }
 };
 else if(p==="/api/analytics/ventas/horarios-tickets"){
  // Cada tramo devuelve totales. El mapa muestra la media de todos los lunes.
  const days=Array(7).fill(0);
  for(let t=Date.parse(url.searchParams.get("desde"));t<=Date.parse(url.searchParams.get("hasta"));t+=86400000)
   days[new Date(t).getUTCDay()]++;
  const m=days[1],f=days[5];
  body={cells:[{weekday:1,hour:9,tickets:2*m,units:7*m,sales:81.5*m},
   {weekday:5,hour:12,tickets:3*f,units:10*f,sales:120.25*f}],
   total:2*m+3*f,totalUnits:7*m+10*f,totalSales:81.5*m+120.25*f};
 }
 else if(p==="/api/analytics/ventas/ticket-medio-rapido")body={
  tickets:5,pharmacies:[{id:"1",name:"Farmacia Centro",tickets:3},
   {id:"2",name:"Farmacia Europa",tickets:2}]
 };
 else if(p==="/api/analytics/ventas/ticket-actividad")body={
  sellers:[{pharmacyId:"1",sellerId:null,tickets:2}],
  series:[{bucket:"2026-11",tickets:2}]
 };
 else if(p==="/api/analytics/ventas/ticket-familias")body={families:[]};
 else if(p==="/api/analytics/dashboard/canales-compra")body={
  available:true,channels:[
   {channel:"cooperativa",value:180,units:10,lines:1},
   {channel:"laboratorio",value:120,units:10,lines:1}
  ],comparisons:[{pharmacyId:"1",articleId:"ART-01",
   articleName:"Artículo prueba",cn:"123456",coopPuc:18,labPuc:12,
   difference:6,differencePct:33.333,potentialSaving:60}],comparisonLimit:80
 };
 else if(p==="/api/tenant/estado")body={
  checkedAt:"2026-10-21T08:00:00Z",sources:["ejecuciones","ventas","compras"],warnings:[],
  pharmacies:[
   {id:"1",name:"Farmacia Centro",code:"ABA",active:true,state:"Actividad reciente",
    lastReceivedAt:"2026-10-21T07:00:00Z",
    sales:{lastReceivedAt:"2026-10-21T07:00:00Z",lastDocumentAt:"2026-10-21T06:59:00Z"},
    purchases:{lastReceivedAt:"2026-10-21T06:55:00Z",lastDocumentAt:"2026-10-21T06:50:00Z"},
    lastRunAt:"2026-10-21T07:00:00Z",flows:[{flow:"ventas",state:"completado",startedAt:"2026-10-21T07:00:00Z"}],incidents:[]},
   {id:"2",name:"Farmacia Europa",code:"EUR",active:true,state:"Sin actividad reciente",
    sales:null,purchases:null,lastRunAt:null,flows:[],incidents:[]}
  ],
  note:"Los movimientos no demuestran conectividad VPN."
 };
 else if(p==="/api/analytics/dashboard/comparador-puc")body={
  available:true,total:1,page:Number(url.searchParams.get("pagina")||1),
  pageSize:Number(url.searchParams.get("tamano")||25),
  rows:[{pharmacyId:"1",articleId:"ART-01",articleName:"Artículo prueba",cn:"123456",
   coopPuc:18,labPuc:12,difference:6,differencePct:33.333,
   cheaper:"Laboratorio",potentialSaving:60}]
 };
 if(["/api/analytics/ventas/totales","/api/analytics/dashboard/compras"].includes(p)&&
  (url.searchParams.get("desde")||"")<"2026-01-01")
  await new Promise(resolve=>setTimeout(resolve,100));
 await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(body)});
});
const by=p=>requests.filter(x=>x.path===p);
try{
 await page.goto(BASE+"/dashboard",{waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Inicio"}).waitFor({timeout:15000});
 await page.waitForFunction(()=>[...document.querySelectorAll(".fm-demo-kpi strong")]
  .slice(0,2).every(el=>el.textContent?.includes("€")),{timeout:12000});
 assert.equal(by("/api/analytics/reportes").length,0,"Inicio no debe lanzar el informe completo");
 assert.equal(by("/api/analytics/ventas").length,0,"Inicio no debe repetir el detalle pesado");
 assert.equal(by("/api/analytics/ventas/totales").length,0,"Inicio consolidado no reconsulta ventas completas");
 assert.equal(by("/api/analytics/dashboard/compras").length,0,"Inicio consolidado no reconsulta recepciones completas");
 assert.equal(await page.locator(".fm-demo-kpi").count(),4);
 // El contenedor de impacto no puede dejar el texto pegado al borde.
 const impact=page.locator(".fm-verified-impact");
 await impact.waitFor({state:"visible",timeout:12000});
 await impact.getByText(/53,50/).waitFor();
 assert.equal(await page.locator(".fm-dashboard-reconciliation-note").count(),0);
 const impactLayout=await impact.evaluate(el=>{
  const style=getComputedStyle(el),rect=el.getBoundingClientRect();
  const head=el.querySelector(".section-heading")?.getBoundingClientRect();
  const foot=el.querySelector(".kpi-grid")?.getBoundingClientRect();
  return {padding:parseFloat(style.paddingLeft),left:rect.left,
   headLeft:head?.left,footLeft:foot?.left,right:rect.right,footRight:foot?.right};
 });
 assert.ok(impactLayout.padding>=14,"La tarjeta de impacto necesita margen interior");
 assert.ok(impactLayout.headLeft>=impactLayout.left+13&&
  impactLayout.footLeft>=impactLayout.left+13&&
  impactLayout.footRight<=impactLayout.right-13,
  "La cabecera o la nota invaden el borde de la tarjeta: "+JSON.stringify(impactLayout));
 await page.locator(".fm-home-change").getByText(/1.000.000,00/).waitFor({timeout:5000});
 const sites=page.locator(".fm-home-site");
 assert.equal(await sites.count(),2);
 assert.match(await sites.first().innerText(),/Farmacia Europa/);
 assert.match(await sites.last().innerText(),/\+100,00 % interanual/);
 await page.setViewportSize({width:360,height:800});
 assert.ok(await page.locator(".fm-home-sites").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await page.setViewportSize({width:1100,height:820});
 const dashboardLabels=await page.locator(".fm-demo-kpi>span").allTextContents();
 assert.deepEqual(dashboardLabels.slice(0,4),["Ventas","Compras","Margen bruto estimado","Diferencia ventas − compras"]);
 const moneyMetrics=await page.locator(".fm-demo-kpi strong").evaluateAll(els=>els.slice(0,2).map(el=>{
  const css=getComputedStyle(el);return {size:parseFloat(css.fontSize),whiteSpace:css.whiteSpace,
   width:el.clientWidth,scroll:el.scrollWidth,value:el.textContent};
 }));
 for(const m of moneyMetrics){
  assert.ok(m.size>=18,"Importe demasiado pequeño: "+JSON.stringify(m));
  assert.equal(m.whiteSpace,"nowrap","No partir importes");
  assert.ok(m.scroll<=m.width+3,"Importe desborda la tarjeta: "+JSON.stringify(m));
 }
 const resultCard=page.locator(".fm-demo-kpi").filter({hasText:"Diferencia ventas − compras"});
 await resultCard.locator("strong").waitFor({state:"visible",timeout:12000});
 const resultText=await resultCard.locator("strong").textContent();
 assert.ok(resultText.includes("1.350.161,90"),"Resultado comercial incorrecto: "+resultText);
 const shortcuts=page.getByRole("group",{name:"Períodos rápidos"});
 assert.deepEqual(await shortcuts.getByRole("button").allTextContents(),
  ["Hoy","Ayer","Esta semana","Este mes","Este año"]);
 priced=0;
 await shortcuts.getByRole("button",{name:"Este año",exact:true}).click();
 await page.waitForFunction(()=>document.querySelector(".fm-unified-filters select")?.value==="this_year");
 assert.equal(await shortcuts.getByRole("button",{name:"Este año",exact:true})
  .getAttribute("aria-pressed"),"true","El atajo seleccionado debe quedar destacado");
 await page.waitForTimeout(200);
 await page.locator(".fm-demo-kpi").filter({hasText:"Unidades vendidas"}).waitFor();
 const dashboardYear=by("/api/analytics/dashboard/consolidados").filter(x=>!x.query.soloVentas).at(-1)?.query.desde;
 assert.ok(/^\d{4}-01-01$/.test(dashboardYear||""),"Este año debe empezar en enero");
 await page.getByRole("button",{name:/Ventas: abrir Ventas/}).first().click();
 await page.getByRole("heading",{name:"Ventas",exact:true}).waitFor({timeout:12000});
 await page.waitForTimeout(200);
 assert.equal(by("/api/analytics/ventas/totales").at(-1)?.query.desde,dashboardYear,
  "Ventas debe conservar el filtro temporal de Inicio");
 assert.equal(await page.getByRole("group",{name:"Períodos rápidos"})
  .getByRole("button",{name:"Este año",exact:true}).getAttribute("aria-pressed"),"true",
  "Al navegar a Ventas debe conservarse el atajo activo");
 await page.getByRole("heading",{name:"Mapa de calor de ventas"}).waitFor({timeout:12000});
 await page.getByRole("heading",{name:"Ventas por vendedor"}).waitFor({timeout:12000});
 await page.locator(".fm-heat-cell").first().waitFor({timeout:12000});

 const evolutionToggle=page.getByRole("group",{name:"Indicador de evolución de ventas"});
 await evolutionToggle.getByRole("button",{name:"Ventas (tickets)",exact:true}).click();
 assert.equal(await evolutionToggle.getByRole("button",{name:"Ventas (tickets)"}).getAttribute("aria-pressed"),
  "true","La evolución debe alternar a tickets sin volver a consultar");
 await evolutionToggle.getByRole("button",{name:"Importe (€)",exact:true}).click();
 const heatToggle=page.getByRole("group",{name:"Indicador del mapa de calor"});
 await heatToggle.getByRole("button",{name:"Ventas (tickets)",exact:true}).click();
 await page.getByRole("cell",{name:/Lunes de 09:00–10:00: 2 tickets/}).waitFor({timeout:12000});
 assert.equal(await heatToggle.getByRole("button",{name:"Ventas (tickets)"}).getAttribute("aria-pressed"),"true");
 await heatToggle.getByRole("button",{name:"Importe (€)",exact:true}).click();
 await page.getByRole("cell",{name:/Lunes de 09:00–10:00: .*81,50/}).waitFor({timeout:12000});
 const sellerToggle=page.getByRole("group",{name:"Indicador por vendedor"});
 await sellerToggle.getByRole("button",{name:"Ventas (tickets)",exact:true}).click();
 assert.ok((await page.locator(".fm-seller-label strong").first().textContent()).includes("tickets"),
  "El ranking por vendedor debe alternar entre importes y tickets");
 const pharmacyToggle=page.getByRole("group",{name:"Indicador por farmacia"});
 await pharmacyToggle.getByRole("button",{name:"Ventas (tickets)",exact:true}).click();
 assert.ok((await page.locator(".fm-so-site-name strong").first().textContent()).includes("tickets"),
  "Las farmacias deben alternar entre importes y tickets");
 assert.equal(await pharmacyToggle.getByRole("button",{name:"Ventas (tickets)"}).getAttribute("aria-pressed"),"true");

 await page.goto(BASE+"/compras",{waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"¿Dónde estamos comprando mejor?"}).waitFor({timeout:12000});
 await page.waitForFunction(()=>document.body.textContent.includes("Artículo prueba"),null,{timeout:12000});
 assert.ok(await page.getByLabel("Paginación de artículos comparables").count()>0,"Comparador PUC con paginador");
 assert.ok(await page.getByRole("button",{name:"Ordenar PUC mayorista*"}).count()>0,"Comparador ordenable");
 await page.goto(BASE+"/dashboard",{waitUntil:"domcontentloaded"});
 assert.equal(await page.getByRole("heading",{name:"Mapa de calor de ventas"}).count(),0,
  "El mapa de calor pertenece a Ventas, no a Inicio");
 assert.equal(await page.getByRole("heading",{name:"¿Dónde estamos comprando mejor?"}).count(),0,
  "La comparativa de costes pertenece a Compras, no a Inicio");
 assert.equal(await page.locator(".fm-dashboard-lazy-detail").count(),0,
  "Inicio no debe renderizar un detalle de artículos sin solicitar");
 assert.ok(by("/api/analytics/ventas/panorama").length>0,
  "Ventas debe compartir una respuesta de familias, horarios y vendedores");
 assert.equal(by("/api/analytics/dashboard/horarios").length,0,
  "Ventas no debe volver a consultar el mapa de calor por separado");
 assert.equal(by("/api/analytics/dashboard/vendedores").length,0,
  "Ventas no debe volver a consultar vendedores por separado");
 for(const endpoint of ["canales-compra","comparador-puc"]){
  assert.ok(by("/api/analytics/dashboard/"+endpoint).length>0,
   "No se lanzó la consulta de compras "+endpoint);
 }
 // Histórico de cinco años: cero llamadas monolíticas y todos los KPI terminan.
 const beforeSales=by("/api/analytics/ventas/totales").length;
 const beforePurchases=by("/api/analytics/dashboard/compras").length;
 const beforeHistory=by("/api/analytics/dashboard/consolidados").length;
 await Promise.all([
  page.waitForResponse(r=>new URL(r.url()).pathname==="/api/analytics/dashboard/consolidados"&&!new URL(r.url()).searchParams.has("soloVentas")&&new URL(r.url()).searchParams.get("desde")<dashboardYear),
  page.locator(".fm-unified-filters select").first().selectOption("60")
 ]);
 // Las respuestas simuladas pueden llegar antes del primer repintado:
 // no exigir que un estado transitorio de carga permanezca visible.
 const loadingTexts=await page.locator(".fm-demo-kpi").allTextContents();
 assert.ok(!loadingTexts.some(t=>/Cargando \d+\/\d+ (bloques|períodos)/.test(t)),
  "No enseñar términos ni cantidades internas de procesamiento");
 await page.waitForFunction(()=>[...document.querySelectorAll(".fm-demo-kpi")].length===4&&
  [...document.querySelectorAll(".fm-demo-kpi")].every(card=>card.getAttribute("aria-busy")==="false"),
  {timeout:18000});
 const salesWindows=by("/api/analytics/ventas/totales").slice(beforeSales);
 const purchaseWindows=by("/api/analytics/dashboard/compras").slice(beforePurchases);
 assert.equal(salesWindows.length,0,
  "El dashboard consolidado evita lanzar agregaciones anuales de ventas");
 assert.equal(purchaseWindows.length,0,
  "El dashboard consolidado evita lanzar agregaciones anuales de compras");
 const history=by("/api/analytics/dashboard/consolidados").slice(beforeHistory).filter(r=>!r.query.soloVentas&&r.query.desde<dashboardYear);
 assert.equal(history.length,1);
 const end=new Date(history[0].query.hasta);
 const start=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-59,1));
 assert.equal(history[0].query.desde,start.toISOString().slice(0,10),
  "El histórico de cinco años se resuelve en una sola petición consolidada");
 await page.waitForFunction(()=>{
  const cards=[...document.querySelectorAll(".fm-demo-kpi")];
  return cards.length===4&&cards.slice(0,2).every(card=>
   card.getAttribute("aria-busy")==="false"&&
   card.querySelector("strong")?.textContent&&
   card.querySelector("strong").textContent!=="—");
 },null,{timeout:15000});
 const values=await page.locator(".fm-demo-kpi").evaluateAll(
  cards=>cards.slice(0,2).map(card=>card.querySelector("strong")?.textContent));
 assert.ok(values.every(v=>v&&v!=="—"),
  "Ventas y compras principales deben estar disponibles: "+JSON.stringify(values));

 // Mes cerrado con evolución diaria: una petición al consolidado reciente.
 const dayCountBefore=by("/api/analytics/dashboard/consolidados").length;
 const yearlyCallsBefore=by("/api/analytics/ventas/totales").length;
 await page.locator(".fm-unified-filters select").first().selectOption("last_month");
 await page.waitForFunction(()=>{
  const label=document.querySelector(".fm-unified-filters select")?.value;
  const cards=[...document.querySelectorAll(".fm-demo-kpi")];
  return label==="last_month"&&cards.length===4&&cards.every(x=>x.getAttribute("aria-busy")==="false");
 },null,{timeout:13000});
 await page.waitForTimeout(120);
 const dailyCalls=by("/api/analytics/dashboard/consolidados").slice(dayCountBefore);
 assert.ok(dailyCalls.some(x=>x.query.granularidad==="day"),
  "Mes pasado debe consultar los consolidados diarios");
 assert.equal(by("/api/analytics/ventas/totales").length,yearlyCallsBefore,
  "Mes pasado no necesita recalcular el historial de ventas");
 await page.goto(BASE+"/estado",{waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Estado de las farmacias"}).waitFor({timeout:12000});
 await page.getByRole("heading",{name:"Seguimiento por farmacia"}).waitFor({timeout:12000});
 await page.waitForFunction(()=>document.body.textContent.includes("Farmacia Europa"),null,{timeout:12000});
 assert.ok(by("/api/tenant/estado").length>0,"Estado consulta las importaciones por farmacia");
 assert.equal(await page.getByRole("button",{name:"Ordenar Situación"}).count(),1,
  "La tabla Estado dispone de ordenación como las demás tablas");
  assert.deepEqual(pageErrors,[],"No debe haber excepciones de React");
 console.log("OK: Inicio sin bloqueo, KPI legibles, fuentes documentales y filtros compartidos");
}finally{await browser.close();}
