// La farmacia aplicada al seguimiento también limita las líneas de ticket.
import {chromium} from "playwright";
import assert from "node:assert/strict";
const BASE=process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175";
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({viewport:{width:1180,height:850}});
const user={email:"qa.scope@example.invalid",name:"QA",role:"superadministrador"};
const pharmacies=[{id:"1",name:"Farmacia Centro",sourceCode:"ABA",active:true},
 {id:"2",name:"Farmacia Norte",sourceCode:"NOR",active:true}];
const base={status:"Activa",start:"2026-10-01",end:"2026-10-31",type:"tres_por_dos",sales:{}};
const promotions=[
 {...base,id:"P1",name:"Campaña Centro y Norte",cns:["123456"],targets:{"1":10,"2":10}},
 {...base,id:"P2",name:"Campaña solo Norte",cns:["234567"],targets:{"2":8}},
 {...base,id:"P3",name:"Campaña coincidente Centro",cns:["123456"],targets:{"1":5}},
 {...base,id:"P4",name:"Campaña de noviembre",start:"2026-11-05",end:"2026-11-25",
  cns:["345678"],targets:{"1":7}},
 {...base,id:"P5",name:"Campaña de octubre a diciembre",start:"2026-10-20",end:"2026-12-10",
  cns:["456789"],targets:{"1":8}}
];
const ticketRequests=[],errors=[];
let salesResponseCompleted=false;
let unlockSalesResponse;
const firstTicketRequest=new Promise(resolve=>{unlockSalesResponse=resolve});
page.on("pageerror",e=>errors.push(e.message));
await page.route("**/api/**",async route=>{
 const request=route.request(),url=new URL(request.url()),path=url.pathname;
 let payload={};
 if(path==="/api/auth/me")payload={user};
 else if(path==="/api/tenant/context")payload={user,
  client:{slug:"ampedia",name:"Ampedia",schema:"ampedia"},role:"superadministrador",
  clients:[{slug:"ampedia",name:"Ampedia"}],modules:{promociones:true,dashboard:true},sections:{dashboard:true,promociones:true,"promociones-objetivos":true,"seguimiento-global":true},
  pharmacies,allowedPharmacyIds:[1,2]};
 else if(path==="/api/tenant/farmacias"||path==="/api/tenant/establecimientos")payload=pharmacies;
 else if(path==="/api/tenant/promociones")payload={promotions,deletedIds:[]};
 else if(path==="/api/ventas/seguimiento"){
  await Promise.race([firstTicketRequest,new Promise(resolve=>setTimeout(resolve,5000))]);
  payload={sales:{}};
  salesResponseCompleted=true;
 }
 else if(path==="/api/ventas/detalle"){
  ticketRequests.push({...request.postDataJSON(),beforeSummary:!salesResponseCompleted});
  unlockSalesResponse();
  payload={rows:[{
   pharmacyId:"1",pharmacyName:"Farmacia Centro",saleId:"7891",lineId:"1",ticket:"T-101",
   at:"2026-10-15T10:00:00Z",cn:"789",sourceArticleId:"789",nationalCode:"123456",
   articleName:"Crema de manos",description:"Crema de manos",
   sellerId:"3",sellerName:"Marta",pvp:10,quantity:2,net:20,lineDiscount:0
  },{
   pharmacyId:"1",pharmacyName:"Farmacia Centro",saleId:"7892",lineId:"2",ticket:"T-102",
   at:"2026-10-15T10:01:00Z",cn:"991",sourceArticleId:"991",nationalCode:null,
   articleName:"Artículo sin CN",description:"Artículo sin CN",
   sellerId:"3",sellerName:"Marta",pvp:6,quantity:1,net:6,lineDiscount:0
  }],total:2};
 }
 await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(payload)});
});
try{
 await page.goto(BASE+"/promociones/seguimiento?estado=Todos&ids=P1,P2,P3&farmacias=1",
  {waitUntil:"domcontentloaded"});
 await page.getByRole("heading",{name:"Consulta de tickets"}).waitFor({timeout:16000});
 for(let i=0;i<80&&!ticketRequests.length;i++)await page.waitForTimeout(150);
 assert.ok(ticketRequests.length>0,"El desglose consulta el servidor");
 assert.ok(ticketRequests.some(req=>req.beforeSummary),
  "Consulta de tickets debería cargarse sin esperar a los agregados");
 const layout=await page.evaluate(()=>{
  const cards=[".report-goals-panel",".fm-followup-tickets",".campaign-cn-panel"]
   .map(selector=>document.querySelector(selector));
  if(cards.some(node=>!node))return null;
  const headings=cards.map(card=>card.querySelector(".section-heading h2")?.getBoundingClientRect().left);
  const boxes=cards.map(card=>card.getBoundingClientRect());
  return {headings,gapGoalsTickets:boxes[1].top-boxes[0].bottom,
   gapTicketsCNs:boxes[2].top-boxes[1].bottom,
   widths:boxes.map(box=>box.width)};
 });
 assert.ok(layout,"Las tres tarjetas de seguimiento deben aparecer");
 assert.ok(Math.max(...layout.headings)-Math.min(...layout.headings)<=3,
  "Los títulos deben quedar alineados: "+JSON.stringify(layout));
 assert.ok(layout.gapGoalsTickets>=15&&layout.gapTicketsCNs>=15,
  "Las tarjetas necesitan la misma separación: "+JSON.stringify(layout));
 assert.ok(Math.max(...layout.widths)-Math.min(...layout.widths)<=3,
  "Las tarjetas deben tener el mismo ancho: "+JSON.stringify(layout));
 for(const request of ticketRequests)
  assert.deepEqual(request.columnFilters.pharmacy,["1"],
   "El filtro de farmacia del consolidado debe aplicarse a los tickets");
 const selector=page.locator(".lab-detail-filters select").first();
 await selector.waitFor({state:"visible",timeout:18000});
 const promoOptions=await selector.locator("option").allTextContents();
 if(!promoOptions.length)console.log("Auditoría seguimiento:",JSON.stringify({
  url:page.url(),text:(await page.locator(".main-content").innerText()).slice(0,2000),
  ticketRequests:ticketRequests.length
 }));
 assert.deepEqual(promoOptions,["Campaña Centro y Norte","Campaña coincidente Centro"],
  "No incluir campañas que pertenecen solo a otras farmacias");
 const withCn=page.locator(".lab-detail-table tbody tr").filter({hasText:"Crema de manos"});
 await withCn.waitFor();
 assert.equal((await withCn.locator("td").nth(4).innerText()).trim(),"123456",
  "El CN verificado se muestra en su columna específica");
 const withoutCn=page.locator(".lab-detail-table tbody tr").filter({hasText:"Artículo sin CN"});
 await withoutCn.waitFor();
 assert.equal((await withoutCn.locator("td").nth(4).innerText()).trim(),"—",
  "El identificador ERP no se presenta como CN");
 await page.getByText(/Una misma venta puede atribuirse a varias promociones/).waitFor();
 // El selector de Seguimiento debe usar la MISMA vigencia mensual que Campañas:
 // P5 empieza en octubre pero continúa en noviembre.
 await page.getByRole("button",{name:/Filtrar campañas/}).click();
 const modal=page.getByRole("dialog",{name:"Filtrar campañas"});
 await modal.getByLabel("Seleccionar mes y año de campañas en seguimiento").fill("2026-11");
 const choices=modal.locator(".report-modal-campaigns .report-choice-body strong");
 assert.deepEqual(await choices.allTextContents(),
  ["Campaña de noviembre","Campaña de octubre a diciembre"],
  "La selección mensual incluye las campañas vigentes que empezaron otro mes");
 await modal.getByRole("button",{name:"Aplicar filtros y visualizar"}).click();
 await modal.waitFor({state:"detached"});
 await page.waitForURL(/mes=2026-11/,{timeout:8000});
 assert.equal(await page.getByLabel("Seleccionar mes y año de seguimiento").inputValue(),"2026-11");
 assert.match(await page.locator(".report-scope-info").innerText(),/noviembre de 2026|noviembre 2026/i);
 assert.match(await page.locator(".report-scope-info").innerText(),/2 promociones seleccionadas/);
 await page.reload({waitUntil:"domcontentloaded"});
 await page.getByLabel("Seleccionar mes y año de seguimiento").waitFor();
 assert.equal(await page.getByLabel("Seleccionar mes y año de seguimiento").inputValue(),"2026-11",
  "El mes y año se conservan al recargar un enlace compartido");
 // Al cambiar desde noviembre (P4 y P5) a octubre (P1, P2, P3 y P5),
 // la campaña transversal P5 no puede impedir seleccionar las otras tres.
 await page.getByLabel("Seleccionar mes y año de seguimiento").fill("2026-10");
 await page.waitForFunction(()=>document.querySelector(".report-scope-info")?.innerText.includes("4 promociones seleccionadas"));
 await page.getByLabel("Seleccionar mes y año de seguimiento").fill("2026-11");
 await page.waitForFunction(()=>document.querySelector(".report-scope-info")?.innerText.includes("2 promociones seleccionadas"));
 await page.reload({waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>document.querySelector(".report-scope-info")?.innerText.includes("2 promociones seleccionadas"));
 await page.getByRole("button",{name:"Ver todos los meses"}).first().click();
 await page.waitForURL(url=>!new URL(url).searchParams.has("mes"),{timeout:8000});
 assert.equal(await page.getByLabel("Seleccionar mes y año de seguimiento").inputValue(),"");
 assert.deepEqual(errors,[],"No hay excepciones de navegador");
 console.log("OK: Seguimiento filtra por mes y año con vigencia real y conserva filtro en URL");
}finally{await browser.close()}
