const safe=v=>typeof v==="string"&&/^[\s]*[=+@-]/.test(v)?"'"+v:v;
export const csv=rows=>"\uFEFF"+rows.map(row=>row.map(v=>'"'+String(safe(v)??"").replaceAll('"','""')+'"').join(";")).join("\r\n");
function download(blob,name){
 const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
async function spreadsheet(rows,colors){
 const {default:Excel}=await import("exceljs");
 const book=new Excel.Workbook(),sheet=book.addWorksheet("Informe",{views:[{state:"frozen",ySplit:1,xSplit:1}]});
 sheet.addRows(rows);
 sheet.columns.forEach((col,i)=>{
  const title=String(rows[0][i]);
  col.width=Math.min(55,Math.max(16,...rows.slice(0,200).map(r=>String(r[i]??"").length+3)));
  if(/importe|€|ventas netas|pvp|facturación|margen estimado|ahorro|precio|coste/i.test(title))col.numFmt='#,##0.00 "€"';
  if(/%/.test(title))col.numFmt='0.00"%"';
 });
 sheet.getRow(1).eachCell(cell=>{cell.font={bold:true,color:{argb:"FFFFFFFF"}};cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF12664E"}}});
 sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:rows[0].length}};
 colors?.forEach((line,i)=>line.forEach((color,j)=>{
  if(/^#[a-f0-9]{6}$/i.test(color))sheet.getCell(i+2,j+2).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF"+color.slice(1).toUpperCase()}};
 }));
 return new Blob([await book.xlsx.writeBuffer()],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
}
// El navegador puede recortar la cuadrícula desplazable al paginar.
function printHeatmaps(copy,doc){
 for(const grid of copy.querySelectorAll(".fm-heat-grid")){
  const table=doc.createElement("table");
  table.style.cssText="width:100%;min-width:0;table-layout:fixed;border-spacing:2px;break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact";
  const size=grid.firstElementChild.children.length>17?8:10;
  for(const row of grid.children){
   const tr=table.insertRow();
   for(const cell of row.children){
    const td=tr.insertCell();
    td.textContent=cell.textContent;
    td.style.cssText="white-space:normal;overflow-wrap:anywhere;text-align:center;padding:7px 1px;font:bold "+size+"pt Arial;color:"+(cell.classList.contains("fm-heat-cell-strong")?"white":"#183344");
    td.style.backgroundColor=cell.style.backgroundColor||"#e3ece9";
   }
  }
  grid.parentElement.replaceWith(table);
  const panel=table.closest(".fm-insight-panel");
  if(panel)panel.style.cssText="display:block!important;width:100%;grid-column:1/-1;overflow:visible!important;break-inside:avoid";
 }
}
async function visual({target,scope,name,page,format}){
 const frame=document.createElement("iframe");
 frame.style.cssText="position:fixed;left:-90000px;top:0;border:0;width:"+Math.max(1080,target.offsetWidth)+"px;height:1200px";
 document.body.append(frame);
 let printing=false;
 try{
  const doc=frame.contentDocument,win=frame.contentWindow;
  const styles=[...document.querySelectorAll('style,link[rel=stylesheet]')].map(node=>new Promise(resolve=>{
   const copy=node.cloneNode(true);copy.onload=copy.onerror=resolve;doc.head.append(copy);if(node.tagName==="STYLE")resolve();
  }));
  const sheet=doc.createElement("style");
  sheet.textContent=`@page{size:A4 landscape;margin:10mm}
  html,body,main.main-content{display:block!important;margin:0!important;padding:0!important;width:auto!important;max-width:none!important;height:auto!important;overflow:visible!important;background:white!important;color:#183344;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  body{padding:15px!important;font-family:Arial,sans-serif}
  .card,svg,.fm-heat-grid,tr{break-inside:avoid}thead{display:table-header-group}
  .fm-heat-sticky,.fm-employee-category-matrix td:first-child,th{position:static!important}
  .fm-so-rank-scroll,.fm-sl-ranking,.fm-heat-scroll,.fm-color-report-scroll,.table-scroll,.fm-seller-list,.card,[class*=scroll]{overflow:visible!important;max-height:none!important;height:auto}
  *{animation:none!important;transition:none!important;box-shadow:none!important}
  .fm-demo-chart,.fm-profit-chart,.fm-purchase-pie,.fm-generic-chart-inner,.fm-sl-pie{height:auto!important}
  `;
  const copy=target.cloneNode(true);
  for(const key of getComputedStyle(target))if(key.startsWith("--"))copy.style.setProperty(key,getComputedStyle(target).getPropertyValue(key));
  const main=document.querySelector("main.main-content");
  const filters=[...main.querySelectorAll('.fm-unified-filter,.fm-unified-header-meta,.fm-so-segment [aria-pressed=true],.smart-filter-row input,.smart-filter-row select')].map(el=>{
   if(el.dataset.reportFilter)return el.dataset.reportFilter;
   const values=[...el.querySelectorAll("input,select")];if(el.matches("input,select"))values.push(el);
   const val=values.map(x=>x.selectedOptions?.[0]?.text||x.value).filter(Boolean).join(", ");
   return values.length?(val?(el.querySelector("span")?.textContent||el.getAttribute("aria-label")||"Filtro")+" "+val:""):el.innerText;
  }).filter(Boolean);
  const header=doc.createElement("div"),logo=document.querySelector(".fm-emblem");
  if(logo){const img=logo.cloneNode();img.style.cssText="max-width:145px;height:38px;object-fit:contain";header.append(img)}
  const title=doc.createElement("h2");title.textContent=scope.client+" · "+name;header.append(title);
  const info=doc.createElement("p");info.textContent=[...new Set(filters)].join(" · ");header.append(info);
  copy.querySelectorAll('nav,.fm-export-caption,.fm-export-table-row,.fm-breadcrumbs,.section-tabs,.fm-export,.fm-table-toolbar,.list-pagination,.table-scroll-hint,.smart-filter-row,.fm-unified-filter,.fm-so-controls,.recharts-tooltip-wrapper,[role=tablist],.goal-accordion-actions,.list-options,script,iframe,input,select,textarea,[hidden]').forEach(x=>x.remove());
  copy.querySelectorAll("button").forEach(x=>{
   if(x.closest("td")&&!x.matches(".btn,.icon-btn")||x.closest("th")||x.matches(".fm-sell-out .fm-demo-kpi")||x.matches(".fm-profit-bar")||x.matches(".fm-sl-family-bar")||x.querySelector(".fm-so-track")||x.closest(".goal-campaign-list")){
    const span=doc.createElement("div");span.className=x.className;span.append(...x.childNodes);x.replaceWith(span);
   }else x.remove();
  });
  if(format!=="PNG")printHeatmaps(copy,doc);
  doc.body.append(header,copy);await Promise.all(styles);doc.head.append(sheet);
  await Promise.all([...doc.images].map(img=>img.decode().catch(()=>{})));await doc.fonts.ready;
  for(const el of copy.querySelectorAll("*")){
   const style=win.getComputedStyle(el);
   if(/auto|scroll/.test(style.overflowX+style.overflowY)){el.style.setProperty("overflow","visible","important");el.style.maxHeight="none";el.style.height="auto"}
  }
  for(const grid of copy.querySelectorAll(".fm-so-grid,.fm-sl-charts,.fm-profit-grid")){
   if(grid.scrollWidth>grid.clientWidth)grid.style.setProperty("display","block","important");
  }
  const width=Math.max(doc.body.scrollWidth,doc.documentElement.scrollWidth)+10;
  if(format!=="PNG"){
   doc.body.style.zoom=String(Math.min(1,1010/width));
   win.addEventListener("afterprint",()=>setTimeout(()=>frame.remove(),500),{once:true});
   win.focus();win.print();printing=true;return;
  }
  const height=doc.body.scrollHeight+20,scale=Math.min(2,16000/Math.max(width,height),Math.sqrt(32000000/(width*height)));
  if(scale<.4)throw Error("Informe demasiado grande para PNG. Usa PDF o acota el período.");
  const {default:capture}=await import("html2canvas");
  const canvas=await capture(doc.body,{width,height,scale,backgroundColor:"#fff",useCORS:true,logging:false});
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
  if(!blob)throw Error("No se pudo generar la imagen.");return blob;
 }finally{if(!printing)frame.remove();else if(frame.isConnected)setTimeout(()=>frame.remove(),300000)}
}
export async function deliver(options){
 const {format,rows,name,colors}=options;
 const filename="Farmetrica-"+name.replace(/[^\p{L}\d-]+/gu,"-").slice(0,90);
 if(format==="CSV")download(new Blob([csv(rows)],{type:"text/csv;charset=utf-8"}),filename+".csv");
 else if(format==="Excel")download(await spreadsheet(rows,colors),filename+".xlsx");
 else {const image=await visual(options);if(image)download(image,filename+".png")}
}
