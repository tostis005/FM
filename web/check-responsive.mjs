// Pruebas visuales de desbordamiento horizontal en viewport reales.
// Ejecutar con: npm install --no-save playwright && npx playwright install chromium
//                npm run dev -- --port 4175   (en otra terminal)
//                node check-responsive.mjs
import {chromium} from "playwright";
import {mkdir,readFile} from "node:fs/promises";
const BASE=process.env.RESPONSIVE_BASE_URL||"http://127.0.0.1:4175";
const routes=[
 "promociones","promociones/seguimiento","promociones/nueva","dashboard","ventas","ventas-sell-out","ventas-empleados","compras",
 "proveedores","stock","stock-sin-recepciones","reposicion","genericos","rentabilidad","rentabilidad-categorias","rentabilidad-detalle-ventas","acciones",
 "informes","asistente","farmacias","usuarios","clientes","accesos","ajustes"
];
const sizes=[
 {width:320,height:740},{width:375,height:812},{width:414,height:896},
 {width:560,height:850},{width:768,height:1024},{width:1024,height:768},
 {width:1440,height:900}
];
const pharmacies=[
 {id:"1",name:"Abadía",city:"",active:true,sourceCode:"ABA",sourceHost:"",sourceDatabase:"Farmatic"},
 {id:"2",name:"Europa",city:"",active:true,sourceCode:"EUR",sourceHost:"",sourceDatabase:"Farmatic"},
 {id:"3",name:"Buenavista",city:"",active:true,sourceCode:"BUE",sourceHost:"",sourceDatabase:"Farmatic"},
 {id:"4",name:"Estación",city:"",active:true,sourceCode:"EST",sourceHost:"",sourceDatabase:"Farmatic"},
 {id:"5",name:"Valdemarías",city:"",active:true,sourceCode:"POL",sourceHost:"",sourceDatabase:"Farmatic"}
];
const modules=Object.fromEntries(
 ["dashboard","promociones","ventas","compras","proveedores","stock","reposicion",
  "genericos","rentabilidad","acciones","informes","asistente"].map(m=>[m,true]));
const user={email:"jose.fraga@gmail.com",name:"Administrador de pruebas",role:"superadministrador"};
const context={user,clients:[{slug:"ampedia",name:"Ampedia"},{slug:"cliente_demo",name:"Cliente de pruebas"}],
 client:{slug:"ampedia",name:"Ampedia",schema:"ampedia"},role:"superadministrador",
 modules,pharmacies};
const client={slug:"ampedia",name:"Ampedia",schema:"ampedia",active:true,modules};
async function mockApi(route){
 const url=new URL(route.request().url());
 const path=url.pathname;
 let payload={};
 if(path==="/api/auth/me")payload={user};
 else if(path==="/api/tenant/context")payload={sections:{dashboard:true},...context,
   client:url.searchParams.get("cliente")==="cliente_demo"
    ? {slug:"cliente_demo",name:"Cliente de pruebas",schema:"cliente_demo"}:context.client,
   modules:url.searchParams.get("cliente")==="cliente_demo"
    ? {...modules,asistente:false}:modules};
 else if(path==="/api/health/database")payload={database:"unavailable",status:"ok"};
 else if(path==="/api/tenant/farmacias"||path==="/api/farmacias")payload=pharmacies;
 else if(path==="/api/admin/clientes")payload=[client];
 else if(path==="/api/tenant/usuarios")payload=[{email:user.email,name:user.name,role:"administrador",pharmacies:[],active:true}];
 else if(path==="/api/admin/domains"||path==="/api/admin/accounts")payload=[];
 else if(path==="/api/auth/config")payload={googleClientId:"",emailCodesAvailable:false,configured:true};
 else if(path==="/api/analytics/ventas/rendimiento-empleados-mensual"||path==="/api/analytics/ventas/rendimiento-empleados-categorias"){
  const month=url.searchParams.get("desde").slice(0,7);
  const base={pharmacyId:"1",pharmacy:"Abadía",sellerId:"E1",sellerName:"Empleado de prueba",month};
  const total={...base,kind:"total",sales:100,tickets:5,units:10};
  payload=path.endsWith("mensual")?{rows:[total]}:{rows:[total,
   {...base,kind:"category",categoryId:"D",family:"Dental",sales:60,tickets:3,units:6},
   {...base,kind:"segment",family:"MEDICACION",sales:40,tickets:2,units:4},
   {...base,kind:"segment",family:"PARAFARMACIA",sales:60,tickets:3,units:6},
   {...base,kind:"category_segment",categoryId:"D",family:"PARAFARMACIA",sales:60,tickets:3,units:6}
  ],categories:[{pharmacyId:"1",categoryId:"D",name:"Dental"}]};
 }
 else if(path==="/api/analytics/ventas/rendimiento-empleados-marcas")
  payload={rows:[{category:"Dental",brand:"Marca de prueba",sales:60}]};
 else if(path==="/api/tenant/empleados/evaluacion")payload={version:1,data:{notes:"Ficha de prueba"}};
 else if(path==="/api/analytics/ventas/sell-out"){
  const month=url.searchParams.get("desde").slice(0,7);
  const data={p:0,site:"ABA",units:5,net:40,gross:50,cost:25};
  const choice={lab:"Laboratorio de prueba",brand:"Marca de prueba"};
  const part=url.searchParams.get("parte");
  payload=part==="catalogo"?[choice]:part==="cierres"?[]:[
   {...data,mon:month},{...data,p:1,mon:url.searchParams.get("base").slice(0,7)},
   ...(part==="resumen"?[]:[choice,{...data,brand:choice.brand},{...data,product:"123456",name:"Producto de prueba"}])
  ];
 }
 else if(path==="/api/analytics/ventas"){
  const filter=url.searchParams.get("farmacias");
  const count=filter?filter.split(",").length:pharmacies.length;
  payload={monthly:[{month:"2026-10",ventas:count*1000,unidades:count*75}],
    products:[],totalProducts:0,totalArticles:count*10};
 }
 else if(path==="/api/analytics/reportes"){
  const selected=url.searchParams.get("farmacias");
  const count=selected?selected.split(",").length:pharmacies.length;
  const money=count*1000;
  const product={id:"1|654321",pharmacyId:"1",cn:"654321",name:"Artículo real de prueba",
   pvp:8,purchaseCost:2,saleUnitPrice:7,unitMargin:5,units:3,value:21,margin:15};
  payload={available:true,monthly:[{month:"2026-10",ventas:money,compras:money/2,unidades:count*75}],
   kpis:{ventas:money,compras:money/2,unidades:count*75,proveedores:count,
    articulosVendidos:count,stock:null,margen:15},
   salesRows:[product],buyRows:[],supplierRows:[],stockRows:url.searchParams.get("modulo")==="stock"?[{
    ...product,units:12,sold:2,unitCost:2,coverage:14,value:24,excessValue:0
   }]:[],replenishmentRows:[],
   profitRows:[product],actions:[],families:[],
   availability:{sales:true,purchases:true,stock:false,stockAsOf:"2026-10-01T10:00:00.000Z",rowsTruncated:false}};
 }
 else if(path==="/api/analytics/stock/sin-recepciones")
  payload={available:true,total:1,page:1,rows:[{
   pharmacyId:"1",pharmacyName:"Abadía",cn:"030303",sourceId:"030303",
   name:"Artículo de stock con CN",supplierName:"Laboratorio",
   stock:12,pvp:4.5,lastReceiptAt:"2023-01-01",lastSaleAt:"2026-09-01"}]};
 else if(path==="/api/analytics/ventas/totales"){
  const selected=url.searchParams.get("farmacias");
  const count=selected?selected.split(",").length:pharmacies.length;
  payload={monthly:[{month:"2026-10",ventas:count*1000,unidades:count*75}],
   series:[{bucket:"2026-10",ventas:count*1000,unidades:count*75}],
   granularity:"month",kpis:{ventas:count*1000,unidades:count*75}};
 }
 else if(path==="/api/analytics/ventas/recuento")payload={totalProducts:30,totalArticles:25};
 else if(path==="/api/analytics/ventas/detalle")
  payload={products:[{id:"1|654321",pharmacyId:"1",name:"Artículo de prueba",
   cn:"654321",units:3,value:21,pvp:8,purchaseCost:2,
   saleUnitPrice:7,unitMargin:5,margin:15,abcdClass:"A"}],hasMore:false,page:1};
 else if(path==="/api/analytics/ventas/familias")payload={families:[]};
 else if(path==="/api/analytics/rentabilidad/familias")payload={families:["Dermocosmética y tratamientos especializados"]};
 else if(path==="/api/analytics/rentabilidad/products"||path==="/api/analytics/rentabilidad/sales"){
  payload={available:true,total:1,hasMore:false,rows:[{
   pharmacyId:"1",pharmacyName:"Farmacia Abadía",articleId:"654321",documentId:"T123",lineId:"1",ticket:"T123",
   cn:"654321",name:"Crema hidratante dermatológica para piel sensible con protección intensiva y aplicación diaria",
   family:"Dermocosmética y tratamientos especializados",laboratory:"Laboratorio farmacéutico internacional",
   at:"2026-10-17T10:30:00Z",units:3,sales:32.45,pvp:12.5,pmc:5,stock:10,coveredSales:32.45,margin:17.45,
   unitPrice:12.5,discount:0,historicalCost:5
  }]};
 }
 else if(path==="/api/genericos/reales"||path==="/api/genericos/conjuntos")
  payload={groups:[],totalGroups:0,summary:{salesUnits:0,revenue:0,purchases:0},
   sales:{available:true},purchases:{available:true}};
 else if(path==="/api/ventas/catalogo")payload={products:[]};
 else if(path==="/api/ventas/cobertura")payload={pharmacies:[]};
 else if(path==="/api/ventas/seguimiento")payload={sales:{}};
 else if(path==="/api/ventas/detalle")payload={rows:[],total:0,offset:0,limit:25};
 else if(path==="/api/ventas/objetivos/buscar"){
  const body=JSON.parse(route.request().postData()||"{}");
  if(body.search==="Paginacion"){
   const start=Number(body.page||0)*180;
   payload={products:Array.from({length:start===0?180:30},(_,i)=>({
    cn:String(700000+start+i),description:"Prueba paginada "+(start+i),
    supplier:"Laboratorio de prueba",sourceId:"ERP-"+(start+i)
   })),hasMore:start===0};
  }else if(Array.isArray(body.cns)&&body.cns.length){
   // Respuesta deliberadamente lenta: mientras espera no deben verse CN sin nombre.
   await new Promise(resolve=>setTimeout(resolve,420));
   payload={products:[
    {cn:"123456",description:"Producto de prueba",supplier:"Laboratorio ejemplo",sourceId:"88"},
    {cn:"654321",description:"Segundo producto Farmatic",supplier:"Laboratorio ejemplo",sourceId:"89"}
   ].filter(item=>body.cns.includes(item.cn)),hasMore:false};
  }else payload={products:[
   {cn:"123456",description:"Producto de prueba",supplier:"Laboratorio ejemplo",sourceId:"88"},
   {cn:null,description:"Ficha ERP sin CN verificable",supplier:null,sourceId:"PO564"}
  ],hasMore:false};
 }
 else if(path==="/api/ventas/objetivos/historico"){
  const body=JSON.parse(route.request().postData()||"{}");
  payload={periods:Object.fromEntries((body.periods||[]).map(p=>
   [p.id,Object.fromEntries((body.pharmacyIds||[]).map(id=>[id,100]))])),
   amounts:Object.fromEntries((body.periods||[]).map(p=>
   [p.id,Object.fromEntries((body.pharmacyIds||[]).map(id=>[id,900]))])),
   // Simular una farmacia con artículo sin stock sincronizado: la campaña
   // debe poder continuar y el objetivo se puede rellenar manualmente.
   stock:body.cns?.length===1&&body.cns[0]==="654321"?{}:
    Object.fromEntries((body.pharmacyIds||[]).map(id=>[id,6])),
   stockUpdatedAt:"2026-11-06T00:00:00Z",
   stockUnavailable:body.cns?.length===1&&body.cns[0]==="654321"};
  await new Promise(resolve=>setTimeout(resolve,550));
 }
 await route.fulfill({status:200,contentType:"application/json",
   headers:{"cache-control":"no-store"},body:JSON.stringify(payload)});
}
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
const failures=[];
await mkdir("responsive-artifacts",{recursive:true});
try{
 for(const viewport of sizes){
   const ctx=await browser.newContext({viewport,deviceScaleFactor:1});
   const page=await ctx.newPage();
   page.on("pageerror",err=>console.error("Error React en pruebas responsive:",err.message));
   await page.route("**/api/**",mockApi);
   // Comprobar que durante la autenticación no se dibuja la antigua maqueta de tarjetas.
   if(viewport.width===375){
     let releaseAuth;
     const authGate=new Promise(resolve=>{releaseAuth=resolve});
     await page.route("**/api/auth/me",async route=>{await authGate;await mockApi(route)});
     try{
       const authRequested=page.waitForRequest("**/api/auth/me",{timeout:12000});
       await page.goto(BASE+"/dashboard",{waitUntil:"domcontentloaded",timeout:20000});
       await authRequested;
       await page.locator(".fm-startup-screen").waitFor({state:"visible",timeout:10000});
       const splash=await page.evaluate(()=>{
         const rect=document.querySelector(".fm-startup-screen").getBoundingClientRect();
         return {top:rect.top,left:rect.left,width:rect.width,height:rect.height,
           viewportWidth:innerWidth,viewportHeight:innerHeight,
           oldCards:document.querySelectorAll(".fm-skeleton-kpis,.fm-loading-panel").length,
           shell:document.querySelectorAll(".workspace").length};
       });
       if(Math.abs(splash.top)>1||Math.abs(splash.left)>1||
          splash.width<splash.viewportWidth-1||splash.height<splash.viewportHeight-1||
          splash.oldCards||splash.shell)
         throw Error("Arranque sin pantalla completa: "+JSON.stringify(splash));
       console.log("OK 375 arranque");
     }catch(error){
       failures.push("375-arranque: "+error.message);
       console.error("FAIL 375 arranque",error.message);
     }finally{
       releaseAuth();
       await page.unroute("**/api/auth/me");
     }
   }
   for(const path of routes){
     try{
       await page.goto(BASE+"/"+path,{waitUntil:"domcontentloaded",timeout:20000});
       await page.locator(".workspace .topbar").waitFor({state:"visible",timeout:12000});
       await page.waitForTimeout(100);
       if(path==="ventas-sell-out"){
         const tables=page.locator(".fm-sell-out table.sell-breakdown");
         await tables.nth(2).locator("tfoot").waitFor({state:"attached",timeout:10000});
         const report=page.locator(".fm-sell-out");
         await report.locator(".fm-export-chart").nth(2).waitFor({state:"visible"});
         const titles=await report.locator(".sell-matrix h3").allTextContents();
         if(titles.join("|")!=="Unidades|PVP con descuento|PVP sin descuento"||await tables.count()!==3)
          throw Error("Desglose de Sell Out incorrecto: "+titles.join(", "));
         if(await report.locator(".fm-export-table").count()!==3||await report.locator(".fm-table-toolbar").count())
          throw Error("Se esperaba un único menú de exportación por tabla");
         for(const [selector,formats] of [[".fm-export-chart",["CSV","Excel","PNG","PDF"]],[".fm-export-table",["CSV","Excel"]]]){
          await report.locator(selector).first().click();
          const dialog=page.locator(".fm-export-dialog");
          for(const name of formats)await dialog.getByRole("button",{name,exact:true}).waitFor({state:"visible"});
          await dialog.getByRole("button",{name:"Cerrar"}).click();
         }
         const first=tables.first();
         if(await first.locator("tbody tr").first().locator("td").nth(1).innerText()!=="5")
          throw Error("La primera columna mensual no contiene las unidades");
         const toggle=page.getByRole("group",{name:"Desglose",exact:true});
         await toggle.getByRole("button",{name:"Por marca",exact:true}).click();
         await first.getByText("Marca de prueba",{exact:true}).first().waitFor({state:"attached",timeout:5000});
         await toggle.getByRole("button",{name:"Por mes",exact:true}).click();
         await first.locator("tfoot").waitFor({state:"attached",timeout:5000});
       }
       if(path==="ventas-empleados"){
         const report=page.locator(".fm-demo-v2");
         const cases=[
          ["Indicadores de rendimiento de empleados",["CSV","Excel","PNG","PDF"]],
          ["Ticket medio por segmento",["CSV","Excel","PNG","PDF"]],
          ["Ventas por empleado y categoría",["CSV","Excel","PNG","PDF","Imprimir"]],
          ["Rendimiento por empleado y farmacia",["CSV","Excel","PNG","PDF","Imprimir"]],
          ["Crecimiento por categoría",["CSV","Excel","PNG","PDF","Imprimir"]],
          ["Comparativa por segmento · Por mes",["CSV","Excel","PNG","PDF","Imprimir"]],
          ["Evolución mensual · Ticket medio · Consolidado",["CSV","Excel","PNG","PDF"]]
         ];
         await report.getByRole("button",{name:"Exportar Comparativa por segmento · Por mes",exact:true}).waitFor({state:"visible",timeout:10000});
         if(viewport.width===1440){
          await page.locator(".fm-report-nav .fm-export-page").waitFor({state:"visible"});
          for(const [name,formats] of cases){
           const button=report.getByRole("button",{name:"Exportar "+name,exact:true});
           if(!await button.evaluate(el=>el.classList.contains("fm-export-chart")&&!el.textContent.trim()))throw Error("El visual no usa el icono de descarga común: "+name);
           await button.click();
           const dialog=page.getByRole("dialog",{name:"Exportar "+name,exact:true});
           for(const format of formats)await dialog.getByRole("button",{name:format,exact:true}).waitFor({state:"visible"});
           await dialog.getByRole("button",{name:"Cerrar"}).click();
          }
          const matrixButton=report.getByRole("button",{name:"Exportar Ventas por empleado y categoría",exact:true});
          await report.locator(".fm-employee-category-matrix td.fm-employee-rank-1").first().waitFor({state:"visible"});
          await matrixButton.click();
          const imageDownload=page.waitForEvent("download",{timeout:30000});
          await page.getByRole("dialog",{name:"Exportar Ventas por empleado y categoría"}).getByRole("button",{name:"PNG",exact:true}).click();
          const imageFile=await imageDownload;
          const png=await readFile(await imageFile.path());
          if(png.subarray(0,8).toString("hex")!=="89504e470d0a1a0a")throw Error("La matriz no se exporta como imagen PNG");
          const greenPixels=await page.evaluate(async base64=>{
           const image=new Image();image.src="data:image/png;base64,"+base64;await image.decode();
           const canvas=document.createElement("canvas");canvas.width=image.width;canvas.height=image.height;
           const context=canvas.getContext("2d");context.drawImage(image,0,0);
           const {data}=context.getImageData(0,0,canvas.width,canvas.height);let count=0;
           for(let i=0;i<data.length;i+=4)if(data[i]===166&&data[i+1]===207&&data[i+2]===142)count++;
           return count;
          },png.toString("base64"));
          if(greenPixels<100)throw Error("La imagen de la matriz no conserva el color de clasificación");
          await report.getByRole("button",{name:"Exportar Rendimiento por empleado y farmacia",exact:true}).click();
          const download=page.waitForEvent("download");
          await page.getByRole("dialog",{name:"Exportar Rendimiento por empleado y farmacia"}).getByRole("button",{name:"CSV",exact:true}).click();
          const downloaded=await download;
          const csv=await readFile(await downloaded.path(),"utf8");
          if(!csv.includes("Empleado de prueba")||!csv.includes("PVP actual"))throw Error("CSV de rendimiento de empleados incompleto");
          const table=report.getByRole("heading",{name:"Rendimiento por empleado y farmacia",exact:true}).locator("xpath=ancestor::section");
          await table.getByRole("row",{name:"Abrir registro"}).first().click();
          await report.getByRole("button",{name:"Ver marcas por categoría"}).click();
          await report.getByRole("button",{name:"Exportar Marcas · Empleado de prueba"}).waitFor({state:"visible"});
          await report.getByRole("button",{name:/Abrir ficha de objetivos y pluses/}).click();
          await report.getByRole("button",{name:/Exportar Ficha anual · Empleado de prueba/}).waitFor({state:"visible"});
         }
       }
       if(path==="stock-sin-recepciones")
         await page.getByRole("heading",{name:"Artículos encontrados"}).waitFor({state:"visible",timeout:12000});
       if(path==="stock")
         await page.getByText("Último inventario conocido").waitFor({state:"visible",timeout:12000});
       if(path==="promociones/nueva"&&viewport.width<=790)
         await page.locator(".fm-objectives-methods").waitFor({state:"visible",timeout:15000});
       // Las acciones de Promociones deben caber dentro del botón, sin
       // recortar el texto. El scroll horizontal de las tablas es intencionado.
       if(viewport.width<=790&&["promociones","promociones/seguimiento","promociones/nueva"].includes(path)){
         const clipped=await page.evaluate(()=>{
           const buttons=document.querySelectorAll(
             ".campaign-header-actions>.btn,"+
             ".fm-objectives .btn,.fm-objectives-methods button,"+
             ".fm-followup-tickets .fm-sales-export-actions .btn"
           );
           return [...buttons].filter(node=>{
             const css=getComputedStyle(node),r=node.getBoundingClientRect();
             return css.display!=="none"&&css.visibility!=="hidden"&&r.width>1&&r.height>1;
           }).map(node=>{
             const r=node.getBoundingClientRect();
             return {text:node.textContent.trim().replace(/\s+/g," ").slice(0,85),
               clipped:node.scrollWidth>node.clientWidth+3,
               outside:r.left < -2||r.right>window.innerWidth+2,
               width:Math.round(r.width),scroll:node.scrollWidth,client:node.clientWidth};
           }).filter(item=>item.clipped||item.outside);
         });
         if(clipped.length)throw Error("Botones de Promociones con texto recortado: "+JSON.stringify(clipped));
       }
       const result=await page.evaluate(()=>({
         viewport:window.innerWidth,
         htmlWidth:document.documentElement.scrollWidth,
         bodyWidth:document.body.scrollWidth,
         contentWidth:document.querySelector(".main-content")?.getBoundingClientRect().width,
         topbarRight:document.querySelector(".topbar-right")?.getBoundingClientRect().right,
         topbarLeft:document.querySelector(".topbar")?.getBoundingClientRect().left,
         reportHeader:(()=>{const node=document.querySelector(".fm-unified-header");
          if(!node)return null;
          const rect=node.getBoundingClientRect();
          const heading=node.querySelector(".fm-unified-heading")?.getBoundingClientRect();
          const meta=node.querySelector(".fm-unified-header-right")?.getBoundingClientRect();
          return {height:Math.round(rect.height),internalGap:heading&&meta?
           Math.round(meta.top-heading.bottom):null};
         })(),
         mobileTopGap:(()=>{
           const bar=document.querySelector(".workspace>.topbar");
           const first=document.querySelector(".workspace>.main-content")?.firstElementChild;
           return bar&&first?Math.round(first.getBoundingClientRect().top-
             bar.getBoundingClientRect().bottom):null;
         })(),
         staleStockPanel:(()=>{
           const panel=document.querySelector(".fm-stale-stock .fm-preview-panel");
           const head=panel?.querySelector(".fm-preview-panel-head h2");
           if(!panel||!head)return null;
           const a=panel.getBoundingClientRect(),b=head.getBoundingClientRect();
           return {left:Math.round(b.left-a.left),right:Math.round(a.right-b.right)};
         })(),
         table:([...document.querySelectorAll(".table-scroll")].map(e=>({
           viewport:e.clientWidth,content:e.scrollWidth}))),
       }));
       // Contrato único para todas las tablas montadas, incluidas las que
       // tienen cabecera doble con filtros y ordenación.
       // En una navegación, React puede desmontar y remontar la tabla entre
       // elegir el nodo y leer sus estilos. Reintentar sólo los estilos vacíos.
       let layouts=[];
       for(let attempt=0;attempt<4;attempt++){
        layouts=await page.locator(".fm-dual-scroll").evaluateAll(roots=>
         roots.map(root=>{
          const pane=[...root.children].find(el=>!el.classList.contains("fm-dual-scroll-top"));
          const head=pane?.querySelector("table > thead");
          return head?{
           sticky:getComputedStyle(head).position,
           vertical:getComputedStyle(pane).overflowY,
           maxHeight:getComputedStyle(pane).maxHeight,
           hasTop:!!root.querySelector(".fm-dual-scroll-top")
          }:null;
         }).filter(Boolean));
        if(layouts.every(item=>item.sticky&&item.vertical&&item.maxHeight))break;
        await page.waitForTimeout(250);
       }
       for(const layout of layouts){
         if(layout.sticky!=="sticky"||!["auto","scroll"].includes(layout.vertical)||
            !layout.hasTop||layout.maxHeight==="none")
           throw Error("Cabecera o scroll uniforme no disponible en "+path+": "+JSON.stringify(layout));
       }
       if(["rentabilidad-categorias","rentabilidad-detalle-ventas"].includes(path)){
        const table=page.locator(".fm-profit-table");
        await table.locator(".fm-profit-item").first().waitFor({state:"visible",timeout:15000});
        const readable=await table.evaluate(el=>{
         const product=el.querySelector('td[data-column="item"]');
         const name=product.querySelector(".fm-profit-item span");
         const headers=[...el.querySelectorAll(".fm-column-head tr:first-child th")].map(th=>{
          const label=th.querySelector(".smart-sort span:first-child")||th.querySelector(".smart-th-label");
          return {text:label?.textContent,width:label?.getBoundingClientRect().width,height:label?.getBoundingClientRect().height};
         });
         const pane=el.closest(".fm-profit-table-scroll");
         return {productWidth:product.getBoundingClientRect().width,nameWidth:name.getBoundingClientRect().width,
          nameHeight:name.getBoundingClientRect().height,fullName:name.textContent,headers,
          internalOverflow:pane.scrollWidth-pane.clientWidth,
          pageOverflow:document.documentElement.scrollWidth-innerWidth,
          topScrollbar:!!pane.parentElement.querySelector(".fm-dual-scroll-top")};
        });
        if(readable.productWidth<260||readable.nameWidth<220||readable.nameHeight>85||
          !readable.fullName.includes("aplicación diaria")||readable.headers.some(h=>h.height>32)||
          readable.pageOverflow>2||!readable.topScrollbar||
          (viewport.width<=768&&readable.internalOverflow<=0))
         throw Error("Tabla de rentabilidad comprimida: "+JSON.stringify(readable));
       }
       if(path==="stock-sin-recepciones"&&(
          !result.staleStockPanel||result.staleStockPanel.left<13||
          result.staleStockPanel.right<13))
         throw Error("Stock sin recepciones sin márgenes: "+JSON.stringify(result.staleStockPanel));
       const excess=Math.max(result.htmlWidth,result.bodyWidth)-result.viewport;
       if(excess>2||result.topbarRight>result.viewport+2){
         throw Error("Desbordamiento de "+excess+"px; "+JSON.stringify(result));
       }
       if(viewport.width<=560&&["promociones","dashboard","ventas"].includes(path)&&
          (result.mobileTopGap===null||result.mobileTopGap>55||result.mobileTopGap<0))
         throw Error("Hueco superior móvil: "+result.mobileTopGap+"px");

       if(path==="dashboard"&&viewport.width<=560&&result.reportHeader&&
          (result.reportHeader.height>205||result.reportHeader.internalGap>40))
         throw Error("Cabecera de Inicio anormalmente alta: "+JSON.stringify(result.reportHeader));

       if(path==="promociones"&&viewport.width<=560&&
          !result.table.some(t=>t.content>t.viewport)){
         throw Error("La tabla de promociones debería desplazarse dentro de su tarjeta");
       }
       if(path==="promociones/nueva"&&viewport.width===375){
         // La pantalla se importa con React.lazy. No medir los controles
         // mientras Suspense todavía presenta el indicador de carga.
         await page.locator(".fm-objectives-base input[type=radio]").first()
          .waitFor({state:"attached",timeout:20000});
         const headers=await page.locator(".fm-objectives-base input[type=radio]").count();
         if(headers!==5)throw Error("Nueva campaña necesita cuatro períodos y stock actual seleccionables (detectados "+headers+")");
         const searchInput=page.getByRole("searchbox",{name:"Buscar por artículo, proveedor o CN"});
         await searchInput.fill("Crema");
         await page.locator(".fm-objectives-results").waitFor({state:"visible",timeout:10000});
         if(await page.locator(".fm-objectives-results .fm-objectives-product").count()!==1)
           throw Error("La búsqueda muestra artículos sin CN seleccionable");
         if(await page.locator(".fm-objectives-results .fm-objectives-product small").count())
           throw Error("Los resultados del buscador deben mostrar solo CN y nombre, sin segunda línea");
         const checkboxSize=await page.locator(".fm-objectives-results .fm-objectives-product input[type=checkbox]")
           .first().evaluate(node=>parseFloat(getComputedStyle(node).width));
         if(checkboxSize<18)throw Error("El checkbox de los resultados es demasiado pequeño: "+checkboxSize);
         await page.getByRole("tab",{name:"Pegar lista de CN"}).click();
         if(await page.locator("#simulator-search-panel").count())
           throw Error("El segundo método sigue mostrando el primero");
         const paste=page.locator("#simulator-paste-panel textarea");
         await paste.fill("123456\n654321");
         await page.getByRole("button",{name:"Añadir CN"}).click();
         await page.locator("#simulator-paste-panel .fm-load-status")
          .waitFor({state:"visible",timeout:5000});
         const duringPaste=await page.locator(".fm-objectives-selected").innerText();
         if(duringPaste.includes("123456")||duringPaste.includes("654321")||
            duringPaste.includes("Nombre no disponible"))
          throw Error("Aparecen CN provisionales antes de recuperar sus nombres: "+duringPaste);
         await page.locator("#simulator-paste-panel .fm-load-status")
          .waitFor({state:"hidden",timeout:8000});
         await page.locator(".fm-objectives-loading-frame[aria-busy=true]")
           .waitFor({state:"visible",timeout:5000});
         await page.locator(".fm-objectives-loading-frame[aria-busy=true]")
           .waitFor({state:"hidden",timeout:12000});
         if(await page.getByText("Selecciona productos para cargar las ventas").count())
           throw Error("Sobra el texto explicativo de la tabla del Simulador");
         await page.getByRole("tab",{name:"Buscar artículos"}).click();
         await page.waitForFunction(()=>{
           const labels=document.querySelector(".fm-objectives-selected")?.textContent||"";
           return labels.includes("123456 - Producto de prueba")&&
             labels.includes("654321 - Segundo producto Farmatic");
         },null,{timeout:10000});
         const selectedLabels=await page.locator(".fm-objectives-selected").textContent();
         if(selectedLabels.includes("CN introducido"))
           throw Error("La selección no debe mostrar CN introducido: "+selectedLabels);
         await page.getByRole("radio",{name:"Usar Mismo mes hace 1 año como base de objetivos"}).check();
         const compact=await page.evaluate(()=>{
           const table=document.querySelector(".fm-objectives-unified-table");
           const rate=document.querySelector(".fm-objectives-rate-line");
           const rateInput=rate?.querySelector("input");
           const objective=document.querySelector(".fm-objectives-goal-cell input");
           const extract=document.querySelector(".fm-sales-simulator");
           const exports=extract?.querySelector(".fm-sales-export-actions");
           return {
             text:table?.querySelector("tbody")?.textContent||"",
             rateWrap:rate?getComputedStyle(rate).flexWrap:null,
             rateWidth:rateInput?.getBoundingClientRect().width||0,
             objectiveWidth:objective?.getBoundingClientRect().width||0,
             extraLabel:rate?.textContent?.includes("Otro"),
             hasExplanation:Boolean(extract?.querySelector(".fm-sales-period-info,.lab-detail-money-help")),
             dateColumn:[...(extract?.querySelectorAll(".data-table thead tr:first-child th")||[])]
               .some(th=>th.textContent.includes("Fecha y hora")),
             exportCount:exports?.querySelectorAll("button:not(.fm-export-table)").length||0,
             exportAligned:Boolean(exports&&exports.getBoundingClientRect().right<=
               extract.getBoundingClientRect().right+1)
           };
         });
         if(/uds\.|€|netos/.test(compact.text))throw Error("La tabla debe mostrar solo unidades numéricas");
         const customRate=page.locator(".fm-objectives-rate-custom input").first();
         if(await customRate.getAttribute("step")!=="1")
           throw Error("Los incrementos solo permiten porcentajes enteros");
         await customRate.fill("9");
         if(await customRate.inputValue()!=="9")
           throw Error("No se puede editar un porcentaje entero");
         if(compact.rateWrap!=="nowrap"||compact.extraLabel||compact.rateWidth>75)
           throw Error("Incrementos sin compactar: "+JSON.stringify(compact));
         if(compact.objectiveWidth>85)throw Error("El campo de objetivo no es compacto");
         if(compact.hasExplanation||compact.dateColumn)
           throw Error("La extracción del Simulador mantiene fechas o textos explicativos");
         if(compact.exportCount!==2||!compact.exportAligned)
           throw Error("Las exportaciones deben quedar agrupadas a la derecha");

         await page.getByRole("radio",{name:"Usar stock actual como base de objetivos"}).check();
         if(await page.locator(".fm-objectives-rate-line").count()!==0)
           throw Error("El modo Stock actual no debe mostrar controles de incremento");
         const stockGoal=page.locator(".fm-objectives-goal-cell input").first();
         if(await stockGoal.inputValue()!=="6")
           throw Error("El objetivo de stock no se ha rellenado desde Farmatic");
         await stockGoal.fill("4");
         await page.getByRole("button",{name:"Crear promoción con esta propuesta",exact:true}).click();
         const campaignDrawer=page.locator(".drawer");
         await campaignDrawer.waitFor({state:"visible",timeout:10000});
         if(!await campaignDrawer.getByRole("radio",{name:"Por fechas"}).isChecked())
           throw Error("La base de stock no determina la duración comercial de una campaña");
         if(!await campaignDrawer.getByLabel("Fecha de fin").count())
           throw Error("Las fechas se configuran en el formulario, después de simular");
         if(await campaignDrawer.locator(".fm-promotion-proposal-month").count())
           throw Error("No se puede escoger mes sin definir las fechas de la promoción");
         if(await campaignDrawer.locator(".increase-controls").count()||
            await campaignDrawer.getByRole("button",{name:"Aplicar",exact:true}).count())
           throw Error("Los objetivos ya calculados no necesitan incremento ni Aplicar");
         const transferred=await campaignDrawer.locator("textarea.cn-area").inputValue();
         if(!transferred.includes("123456")||!transferred.includes("654321"))
           throw Error("Los CN pegados no se transfieren al formulario lateral");
         const targets=await page.locator(".drawer .target-row").count();
         if(targets!==pharmacies.length)throw Error("Las farmacias no se transfieren al panel: "+targets);
         if(await page.locator(".drawer .target-row input").first().inputValue()!=="4")
           throw Error("El objetivo de stock editado no se transfiere al formulario lateral");
         await page.locator(".drawer-top button[aria-label=Cerrar]").click();
         // El flujo nuevo regresa al listado con el formulario a la derecha.
         // La segunda comprobación de stock empieza en un planificador nuevo.
         if(new URL(page.url()).pathname!=="/promociones")
          throw Error("Continuar desde Nueva campaña debe volver al listado");
         await page.goto(BASE+"/promociones/nueva",{waitUntil:"domcontentloaded"});
         await page.getByRole("tab",{name:"Pegar lista de CN"}).click();
         await page.locator(".fm-objectives-paste textarea").fill("123456\n654321");
         await page.getByRole("button",{name:"Añadir CN"}).click();
         await page.getByRole("button",{name:"Quitar 123456"}).waitFor({timeout:12000});
         await page.getByRole("radio",{name:"Usar stock actual como base de objetivos"}).check();
         // Al faltar stock para la selección, el objetivo es editable y
         // "Continuar" debe seguir disponible sin mensajes técnicos.
         await page.getByRole("button",{name:"Quitar 123456"}).click();
         await page.locator(".fm-objectives-loading-frame[aria-busy=true]")
           .waitFor({state:"visible",timeout:5000});
         await page.locator(".fm-objectives-loading-frame[aria-busy=true]")
           .waitFor({state:"hidden",timeout:12000});
         if(await stockGoal.inputValue()!=="")
           throw Error("Sin stock, el objetivo manual debe empezar vacío");
         if(!await page.getByRole("button",{name:"Crear promoción con esta propuesta",exact:true}).isDisabled())
           throw Error("Se deben completar los objetivos manuales antes de continuar");
         if(await page.getByText(/El objetivo se rellena con las existencias|Datos sincronizados desde Farmatic|stock de Farmatic no está disponible/i).count())
           throw Error("El modo stock sigue mostrando explicaciones que deben eliminarse");
         for(const input of await page.locator(".fm-objectives-goal-cell input").all())await input.fill("3");
         await page.getByRole("button",{name:"Crear promoción con esta propuesta",exact:true}).click();
         await page.locator(".drawer").waitFor({state:"visible",timeout:10000});
         if(await page.locator(".drawer .target-row input").first().inputValue()!=="3")
           throw Error("El objetivo manual sin stock no llega al formulario de campaña");
         await page.locator(".drawer-top button[aria-label=Cerrar]").click();
         await page.goto(BASE+"/promociones/nueva",{waitUntil:"domcontentloaded"});
         await searchInput.fill("Paginacion");
         await page.locator(".fm-objectives-results .fm-objectives-product").first()
           .waitFor({state:"visible",timeout:10000});
         await page.waitForFunction(()=>
          document.querySelectorAll(".fm-objectives-results .fm-objectives-product").length===180,
          null,{timeout:10000});
         await page.getByRole("button",{name:"Mostrar más artículos"}).click();
         await page.waitForFunction(()=>
          document.querySelectorAll(".fm-objectives-results .fm-objectives-product").length===210,
          null,{timeout:10000});
         if(await page.getByRole("button",{name:"Mostrar más artículos"}).count())
           throw Error("Sigue mostrando más tras consumir la última página");

         if(await page.locator(".drawer-backdrop").count())throw Error("El formulario no se puede cerrar");
         await page.getByRole("tab",{name:"Pegar lista de CN"}).click();
         await paste.fill("");
         const placeholder=await paste.getAttribute("placeholder");
         if(!placeholder||!placeholder.includes("123456"))
           throw Error("No se recupera el placeholder al vaciar los CN");
       }
       if(path==="promociones"&&viewport.width===375){
         const paired=await page.locator(".fm-dual-scroll").first().evaluate(root=>{
           const top=root.querySelector(".fm-dual-scroll-top");
           const bottom=root.querySelector(".table-scroll");
           if(!top||!bottom)return {ok:false,reason:"faltan barras"};
           top.scrollLeft=85;top.dispatchEvent(new Event("scroll"));
           return {ok:Math.abs(bottom.scrollLeft-top.scrollLeft)<=1&&
            top.scrollWidth>top.clientWidth,reason:"barras no sincronizadas"};
         });
         if(!paired.ok)throw Error("El scroll superior e inferior debe estar sincronizado: "+paired.reason);
       }
       if(path==="promociones"&&viewport.width===375){
         // Los KPI pertenecen a Seguimiento, no al listado de trabajo.
         if(await page.locator(".campaign-metrics").count()!==0)
           throw Error("Gestión de promociones no debe mostrar los KPI de Seguimiento");
         if(await page.locator(".fm-campaign-management-table thead th").filter({hasText:"Acciones"}).count()!==1)
           throw Error("La gestión de promociones debe mantener sus acciones");
       }
       if(path==="promociones"&&viewport.width===375){
         const quick=page.getByRole("group",{name:"Períodos rápidos"});
         if(await quick.getByRole("button").count()!==5)
           throw Error("Promociones debe incluir cinco accesos rápidos");
         await quick.getByRole("button",{name:"Este mes",exact:true}).click();
         const dates=await page.locator(".fm-unified-filters input[type=date]").evaluateAll(
           els=>els.map(el=>el.value));
         if(dates.length!==2||!dates.every(date=>/^20\d{2}-\d{2}-\d{2}$/.test(date)))
           throw Error("Los accesos de promociones deben aplicar las fechas Desde/Hasta");
         if(await quick.getByRole("button",{name:"Este mes",exact:true}).getAttribute("aria-pressed")!=="true")
           throw Error("El acceso rápido debe mostrarse seleccionado");
       }
       if(["dashboard","ventas","compras","stock","reposicion",
         "genericos","rentabilidad","informes"].includes(path)&&viewport.width===375){
         // El shell aparece antes del módulo lazy: 100 ms no garantizan los filtros.
         const quick=page.getByRole("group",{name:"Períodos rápidos"});
         await quick.getByRole("button").first().waitFor({state:"visible",timeout:10000});
         const count=await quick.getByRole("button").count();
         if(count!==5)throw Error("Faltan accesos rápidos en "+path+": "+count);
       }
       if(path==="dashboard"&&viewport.width===375){
         const firstMetric=page.locator(".fm-demo-kpi").first().locator("strong");
         await page.waitForFunction(()=>document.querySelector(".fm-demo-kpi strong")?.textContent!=="—");
         const before=await firstMetric.textContent();
         await page.locator(".fm-unified-filters .multi-filter-trigger").first().click();
         const popup=page.locator(".multi-filter-popover");
         await popup.getByText("Abadía",{exact:true}).click();
         await popup.getByText("Europa",{exact:true}).click();
         await popup.getByRole("button",{name:"Listo"}).click();
         await page.waitForFunction(previous=>{const now=document.querySelector(".fm-demo-kpi strong")?.textContent;return Boolean(now&&now!==previous&&now!=="—");},before,{timeout:10000});
         const after=await firstMetric.textContent();
         if(before===after)throw Error("La selección de dos farmacias no recalcula los KPI");
         await page.locator(".fm-demo-kpi").first().click();
         await page.getByRole("heading",{name:"Ventas",exact:true}).waitFor();
       }
       if(path==="promociones"&&viewport.width<=768){
         const toggle=page.locator(".mobile-toggle");
         await toggle.click();
         await page.locator(".sidebar.sidebar-open").waitFor({state:"visible"});
         // Logo y navegación comparten el scroll del propio panel.
         const scroll=await page.locator("#farmetrica-sidebar").evaluate(el=>({
           scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,
           overflow:getComputedStyle(el).overflowY,
           menuOverflow:getComputedStyle(el.querySelector(".side-nav")).overflowY}));
         if(scroll.overflow!=="auto"||scroll.menuOverflow!=="visible")
           throw Error("El scroll debe pertenecer a todo el panel lateral");
         if(scroll.scrollHeight>scroll.clientHeight){
           await page.locator("#farmetrica-sidebar").evaluate(el=>el.scrollTop=el.scrollHeight);
         }
         await page.keyboard.press("Escape");
         if(await page.locator(".sidebar.sidebar-open").count())
           throw Error("El menú móvil no se cierra al pulsar Escape");
       }
       console.log("OK",viewport.width,path);
     }catch(error){
       const id=viewport.width+"-"+path.replaceAll("/","-");
       failures.push(id+": "+error.message);
       await page.screenshot({path:"responsive-artifacts/"+id+".png",
         fullPage:true,timeout:5000}).catch(()=>{});
       console.error("FAIL",id,error.message);
     }
   }
   // El mismo superadministrador no debe ver IA en un cliente desactivado.
   if([375,1440].includes(viewport.width)){
    try{
     await page.goto(BASE+"/dashboard",{waitUntil:"domcontentloaded"});
     const launcher=page.getByRole("button",{name:"Abrir asistente de Farmétrica"});
     await launcher.waitFor({state:"visible",timeout:12000});
     const selector=page.getByRole("combobox",{name:"Cambiar de cliente"});
     await selector.selectOption("cliente_demo");
     await launcher.waitFor({state:"detached",timeout:12000});
     if(await page.locator(".fm-ai-root").count())
      throw Error("El diálogo del asistente permanece en un cliente desactivado");
     await selector.selectOption("ampedia");
     await launcher.waitFor({state:"visible",timeout:12000});
     console.log("OK",viewport.width,"asistente por cliente");
    }catch(error){
     failures.push(viewport.width+"-permisos-asistente: "+error.message);
     console.error("FAIL",viewport.width,"asistente por cliente",error.message);
    }
   }
   await ctx.close();
 }
}finally{await browser.close()}
if(failures.length){
 console.error("\n"+failures.length+" errores de diseño responsive:\n"+failures.join("\n"));
 process.exitCode=1;
}else console.log("\nTodas las páginas caben en pantalla; tablas desplazables.");
