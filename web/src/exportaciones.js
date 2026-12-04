import {notifyExport} from "./activityAudit.js";
import { isValidCN } from "./cns.js";
import { ticketLineAmounts } from "./ticketLineAmounts.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ZIP_MIME = "application/zip";
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function escapeXml(value) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function columnName(index) {
  let result = "";
  while (index > 0) {
    index -= 1;
    result = String.fromCharCode(65 + (index % 26)) + result;
    index = Math.floor(index / 26);
  }
  return result;
}

function worksheetXml(rows, widths = [], dateCols = [], timeCols = [], percentCols = [], heatmapCols = [], remainingColumn = null, ticketHighlight = null) {
  const markedRows=new Set(ticketHighlight?.rowIndexes||[]);
  const columnWidths = widths.length
    ? "<cols>" + widths.map((width, index) => '<col min="' + (index + 1) +
      '" max="' + (index + 1) + '" width="' + width + '" customWidth="1"/>').join("") + "</cols>"
    : "";
  const body = rows.map((row, rowIndex) => {
    const cells = row.map((value, colIndex) => {
      if (value === null || value === undefined) return "";
      const ref = columnName(colIndex + 1) + (rowIndex + 1);
      const colored=rowIndex>0&&heatmapCols.includes(colIndex)&&typeof value==="number"&&Number.isFinite(value);
      const isRemaining=rowIndex>0&&remainingColumn?.index===colIndex&&typeof value==="number"&&Number.isFinite(value);
      const missing=isRemaining?(Number(row[remainingColumn.goalIndex])||0)-(Number(row[remainingColumn.soldIndex])||0):0;
      const marked=rowIndex>=2&&colIndex===ticketHighlight?.columnIndex&&markedRows.has(rowIndex);
      const style=marked?' s="11"':isRemaining?' s="'+(missing>0?8:missing<0?9:10)+'"':
        colored?' s="'+(value>=100?5:value>=80?6:7)+'"':
        rowIndex===0||(dateCols.length&&rowIndex===1)?' s="1"':
        (typeof value==="number"&&dateCols.includes(colIndex)?' s="2"':
         typeof value==="number"&&timeCols.includes(colIndex)?' s="3"':
         typeof value==="number"&&percentCols.includes(colIndex)?' s="4"':"");
      if (typeof value === "number" && Number.isFinite(value)) {
        return '<c r="' + ref + '"' + style + '><v>' + value + '</v></c>';
      }
      return '<c r="' + ref + '" t="inlineStr"' + style +
        '><is><t xml:space="preserve">' + escapeXml(value) + '</t></is></c>';
    }).join("");
    return '<row r="' + (rowIndex + 1) + '">' + cells + "</row>";
  }).join("");
  return XML_HEADER + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    columnWidths + "<sheetData>" + body + "</sheetData></worksheet>";
}

async function workbook(sheets) {
  const {default: JSZip}=await import("jszip");
  const zip = new JSZip();
  const types = [
    XML_HEADER,
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'),
    "</Types>",
  ].join("");
  zip.file("[Content_Types].xml", types);
  zip.file("_rels/.rels", XML_HEADER +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>");
  zip.file("xl/workbook.xml", XML_HEADER +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets.map((sheet, index) => '<sheet name="' + escapeXml(sheet.name) + '" sheetId="' +
      (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join("") +
    "</sheets></workbook>");
  zip.file("xl/_rels/workbook.xml.rels", XML_HEADER +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((_, index) => '<Relationship Id="rId' + (index + 1) +
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' +
      (index + 1) + '.xml"/>').join("") +
    '<Relationship Id="rId' + (sheets.length + 1) +
    '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>");
  zip.file("xl/styles.xml", XML_HEADER +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="hh:mm:ss"/><numFmt numFmtId="166" formatCode="0.00%"/></numFmts>' +
    '<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFB42318"/><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FF16704B"/><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FF242424"/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF128867"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9F3E4"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF1CA"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE1DD"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDFF4E8"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="12"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="5" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFill="1"/></cellXfs>' +
    "</styleSheet>");
  sheets.forEach((sheet, index) => zip.file("xl/worksheets/sheet" + (index + 1) + ".xml",
    worksheetXml(sheet.rows, sheet.widths, sheet.dateCols || [], sheet.timeCols || [], sheet.percentCols || [], sheet.heatmapCols || [], sheet.remainingColumn || null, sheet.ticketHighlight || null)));
  return zip.generateAsync({ type: "blob", mimeType: XLSX_MIME, compression: "DEFLATE" });
}

function total(values) {
  return Object.values(values || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
}

function completion(sold, goal) {
  return goal > 0 ? Math.round((sold / goal) * 100) : 0;
}

function promotionSheets(promo, pharmacyName) {
  const goal = total(promo.targets);
  const sold = total(promo.sales);
  return [
    { name: "Resumen", widths: [29, 64], rows: [
      ["Campo", "Valor"],
      ["Promoción", promo.name],
      ["Identificador", promo.id],
      ["Estado", promo.status],
      ["Descripción", promo.description],
      ["Inicio", promo.start],
      ["Fin", promo.end],
      ["CNs diferentes", (promo.cns || []).length],
      ["Farmacias participantes", Object.keys(promo.targets || {}).length],
      ["Objetivo (unidades)", goal],
      ["Vendidas (unidades)", sold],
      ["Cumplimiento (%)", completion(sold, goal)],
      ["Origen de ventas", promo.salesSource || "Sin conexión de ventas reales"],
    ] },
    { name: "Farmacias", widths: [19, 34, 24, 24, 22], rows: [
      ["ID farmacia", "Farmacia", "Objetivo (uds.)", "Vendidas (uds.)", "Cumplimiento (%)"],
      ...Object.entries(promo.targets || {}).map(([id, target]) => {
        const units = Number(promo.sales?.[id] || 0);
        return [id, pharmacyName(id), Number(target) || 0, units, completion(units, Number(target) || 0)];
      }),
    ] },
    { name: "CNs", widths: [26], rows: [
      ["CN (6 dígitos)"], ...(promo.cns || []).map(cn => [cn]),
    ] },
  ];
}

function fileName(promo) {
  const safe = String(promo.name || "promocion").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 45);
  return "promocion-" + String(promo.id).replace(/[^a-zA-Z0-9_-]/g, "") + "-" + safe + ".xlsx";
}

function downloadBlob(blob, name) {
  notifyExport();
  // Android puede clasificar la descarga por MIME antes de respetar el nombre.
  // Un XLSX es un contenedor ZIP, pero no debe anunciarse como application/zip.
  const expectedType = /\.xlsx$/i.test(name) ? XLSX_MIME : /\.zip$/i.test(name) ? ZIP_MIME : blob.type;
  const typedBlob = blob.type === expectedType ? blob : blob.slice(0, blob.size, expectedType);
  const link = document.createElement("a");
  const url = URL.createObjectURL(typedBlob);
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function ensureValidCNs(promo) {
  if ((promo.cns || []).some(cn => !isValidCN(cn))) {
    throw new Error("No se pueden exportar CNs que no tengan exactamente seis dígitos");
  }
}
export async function exportPromotionExcel(promo, pharmacyName) {
  ensureValidCNs(promo);
  const blob = await workbook(promotionSheets(promo, pharmacyName));
  downloadBlob(blob, fileName(promo));
}

/** Propuestas de compra por laboratorio, no equivale a envío ni pedido confirmado. */
export async function exportGenericOfferOrders(orders,filename="propuestas-genericos.xlsx"){
 if(!Array.isArray(orders)||!orders.length)throw Error("No hay unidades asignadas para exportar");
 const sheets=orders.map((order,i)=>({
  name:(String(i+1)+"-"+String(order.laboratory||"Laboratorio")
   .replace(/[\[\]:*?\/\\]/g," ").slice(0,27)).slice(0,31),
  widths:[14,65,30,14,22,22,18],
  rows:[
   ["CN","Medicamento AEMPS","Farmacia","Unidades","PUC ofertado IVA incl. (€)",
    "Importe orientativo (€)","DCPF"],
   ...order.lines.flatMap(line=>(line.pharmacies||[])
    .filter(p=>Number(p.units)>0).map(p=>[
     line.cn,line.name,p.name,Number(p.units),Number(line.puc),
     Math.round(Number(p.units)*Number(line.puc)*100)/100,line.dcpf
    ]))
  ]
 }));
 downloadBlob(await workbook(sheets),filename);
}

export async function exportAllPromotionsZip(promotions, pharmacyName) {
  const {default: JSZip}=await import("jszip");
  promotions.forEach(ensureValidCNs);
  const archive = new JSZip();
  const summary = [
    ["ID", "Promoción", "Estado", "Inicio", "Fin", "CN", "Farmacias", "Objetivo (uds.)", "Vendidas (uds.)", "Cumplimiento (%)"],
    ...promotions.map(promo => {
      const goal = total(promo.targets);
      const sold = total(promo.sales);
      return [promo.id, promo.name, promo.status, promo.start, promo.end, (promo.cns || []).length,
        Object.keys(promo.targets || {}).length, goal, sold, completion(sold, goal)];
    }),
  ];
  archive.file("resumen-general.xlsx", await workbook([{
    name: "Todas las campañas", widths: [16, 45, 20, 19, 19, 15, 18, 23, 23, 22], rows: summary,
  }]));
  for (const promo of promotions) {
    archive.file(fileName(promo), await workbook(promotionSheets(promo, pharmacyName)));
  }
  downloadBlob(await archive.generateAsync({ type: "blob", mimeType: ZIP_MIME, compression: "DEFLATE" }),
    "farmetrica-todas-las-promociones.zip");
}


const LAB_HEADERS = [
  "NumeroDoc","FECHA","HORA","Codigo","Descripcion","Pvp",
  "Cantidad","ImporteBruto","DescuentoLinea","ImporteNeto","%DTO LINEA"
];
function madridParts(isoDate){
  const formatter=new Intl.DateTimeFormat("en-GB",{
    timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"
  });
  const p=Object.fromEntries(formatter.formatToParts(new Date(isoDate)).map(x=>[x.type,x.value]));
  const serial=Math.round((Date.UTC(+p.year,+p.month-1,+p.day)-Date.UTC(1899,11,30))/86400000);
  const time=(Number(p.hour)*3600+Number(p.minute)*60+Number(p.second))/86400;
  return {serial,time};
}
// Desglose exclusivamente de presentación: no alterar el cálculo de lotes,
// los tickets ni los importes del ERP. Repartir los céntimos sobrantes sin
// duplicar totales y conservar la precisión original (hasta seis decimales).
const labUnitCount=quantity=>Number.isSafeInteger(quantity)&&quantity>1?quantity:1;
export function* labUnitAmounts(amounts){
  const count=labUnitCount(amounts.quantity);
  if(count===1){yield amounts;return;}
  const values=[amounts.gross,amounts.lineDiscount,amounts.net];
  const scale=values.some(v=>v!==null&&Math.abs(v*100-Math.round(v*100))>1e-7)?1000000:100;
  const scaled=v=>v===null?null:Math.round(v*scale);
  const [gross,discount,net]=values.map(scaled);
  const share=(total,index)=>total===null?null:
    Math.round(total*(index+1)/count)-Math.round(total*index/count);
  for(let i=0;i<count;i++){
    const d=share(discount,i),n=share(net,i);
    // Cuando el bruto original se obtiene de neto + descuento, reconstruir
    // cada bruto con sus componentes para que la identidad siga cumpliéndose.
    const g=n!==null&&d!==null?n+d:share(gross,i);
    yield {...amounts,quantity:1,gross:g===null?null:g/scale,
      lineDiscount:d===null?null:d/scale,net:n===null?null:n/scale,
      discountRate:g!==null&&g>0&&d!==null?d/g:null};
  }
}
export async function buildLabSalesExcel(promo,lines,{includeSeller=false,mode="real",establishmentNames={}}={}){
  ensureValidCNs(promo);
  const ordered=[...lines].sort((a,b)=>new Date(a.at)-new Date(b.at));
  const sourceCN=line=>{
    const national=String(line.nationalCode||"").trim();
    const origin=String(line.cn||"").trim();
    // No exportar un identificador ERP como CN si no consta en el catálogo
    // nacional o en el listado de CN de esta promoción.
    return national||(promo.cns.includes(origin)?origin:"");
  };
  const rows=[
    [promo.name],
    includeSeller?["VENDEDOR",...LAB_HEADERS,"Establecimiento"]:[...LAB_HEADERS,"Establecimiento"],
  ];
  const rowCount=ordered.reduce((total,line)=>total+labUnitCount(ticketLineAmounts(line,{absolute:true}).quantity),0);
  if(rowCount>1048574)throw Error("El desglose por unidades supera el límite de filas de Excel. Reduce el periodo de exportación.");
  const highlightedRows=[];
  for(const line of ordered){
    const {serial,time}=madridParts(line.at);
    for(const amounts of labUnitAmounts(ticketLineAmounts(line,{absolute:true}))){
      if(mode==="real"&&line.inPromotion===true)highlightedRows.push(rows.length);
      rows.push([
        ...(includeSeller?[String(line.sellerName||line.sellerId||"")]:[]),
        line.ticket||"",serial,time,
        sourceCN(line),line.articleName||line.description||"",
        amounts.pvp,amounts.quantity,amounts.gross,
        amounts.lineDiscount,amounts.net,amounts.discountRate,
        establishmentNames[String(line.pharmacyId)]||line.pharmacyName||String(line.pharmacyId||""),
      ]);
    }
  }
  const productMap=new Map();
  for(const line of ordered){
    const cn=sourceCN(line);if(!cn)continue;
    const previous=productMap.get(cn);
    const name=String(line.articleName||line.description||"").trim();
    const pvp=ticketLineAmounts(line,{absolute:true}).pvp;
    productMap.set(cn,[cn,name||previous?.[1]||"",pvp??previous?.[2]??null]);
  }
  const products=[["Código","Descripción","P.v.p."],...productMap.values()];
  // Exportar importes numéricos: el porcentaje utiliza el formato Excel 0,00 %.
  // Las devoluciones muestran cantidades e importes absolutos sin tocar el origen.
  const blob=await workbook([
    {name:"Export",rows,widths:[...(includeSeller?[26]:[]),23,17,15,14,65,14,13,19,20,19,20,32],
      dateCols:[includeSeller?2:1],timeCols:[includeSeller?3:2],
      percentCols:[includeSeller?11:10],
      ticketHighlight:{columnIndex:includeSeller?1:0,rowIndexes:highlightedRows}},
    {name:"Hoja1",rows:products,widths:[17,72,16]},
  ]);
  const safe=String(promo.name||"promocion").normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"").replace(/[^a-zA-Z0-9_-]+/g,"_").slice(0,55);
  const id=String(promo.id||"").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,24);
  const name=(safe||"promocion")+(id?"_"+id:"")+(mode==="simulated"?"_promociones_aplicadas":"")+"_laboratorio.xlsx";
  return {blob,name};
}
export async function exportLabSalesExcel(promo,lines,options={}) {
  const {blob,name}=await buildLabSalesExcel(promo,lines,options);
  downloadBlob(blob,name);
}
export async function buildLabSalesZip(items,options={}) {
  const {default: JSZip}=await import("jszip");
  if(!items.length)throw new Error("Selecciona al menos una promoción");
  const archive=new JSZip();
  const seen=new Set();
  for(const {promo,lines} of items){
    const {blob,name}=await buildLabSalesExcel(promo,lines,options);
    // Evitar sobrescrituras si varias promociones se llaman igual.
    let unique=name,index=2;
    while(seen.has(unique)){unique=name.replace(/\.xlsx$/,"_"+index+++".xlsx");}
    seen.add(unique);
    archive.file(unique,await blob.arrayBuffer());
  }
  const blob=await archive.generateAsync({type:"blob",mimeType:ZIP_MIME,compression:"DEFLATE"});
  return {blob,name:"laboratorios_"+items.length+"_promociones"+(options.mode==="simulated"?"_aplicadas":"")+".zip"};
}
export async function exportLabSalesZip(items,options={}) {
  const {blob,name}=await buildLabSalesZip(items,options);
  downloadBlob(blob,name);
}

// Excel real (.xlsx) reutilizando el generador existente. Los encabezados
// de farmacia conservan sus cinco columnas, sin colapsar los CN en números.
export async function exportLaboratoryOrderWorkbook(rows,filename,orderRows=null,type="parafarmacia"){
 const widths=rows[0]?.map((_,i)=>i===0?19:i===1?52:i===rows[0].length-1?48:14)||[];
 const sheets=orderRows?[
  {name:type==="parafarmacia"?"Pedido central Pedia":"Pedidos por farmacia",
   rows:orderRows,widths:orderRows[0]?.map((_,i)=>i===orderRows[0].length-1?48:i===0?24:i===1?35:18)||[]},
  {name:"Detalle por farmacia",rows,widths}
 ]:[{name:"Pedido laboratorio",rows,widths}];
 const blob=await workbook(sheets);
 downloadBlob(blob,filename);
}

/** Descarga del mismo seguimiento mostrado y copiado para correo, con semáforo
 * persistente en Excel y sin alterar los formatos de exportación al laboratorio. */
export async function exportObjectiveTrackingExcel(rows,{title="Seguimiento de objetivos",month="",mode="promotion"}={}){
 const safeMonth=/^20\d{2}-\d{2}$/.test(month)?month:"todos-los-meses";
 const data=[["Promoción","Farmacia","Objetivo (uds.)","Vendidas (uds.)","Restantes (uds.)",
   "Avance objetivo (%)","Plazo transcurrido (%)","Ritmo (%)","Estado"],
  ...rows.map(row=>{
   const goal=Number(row.goal)||0,sold=Number(row.sold)||0;
   return [String(row.promotion||""),String(row.pharmacy||""),
    goal,sold,Math.abs(goal-sold),
    row.pct===null?null:Number(row.pct),
    row.elapsedPct===null?null:Number(row.elapsedPct),
    row.pacePct===null?null:Number(row.pacePct),
    String(row.status||"")];
  })];
 // Restantes refleja unidades pendientes (rojo), exactas (negro) o excedidas (verde).
 // Solo Ritmo lleva semáforo por plazo; el % absoluto no indica si se va en plazo.
 const blob=await workbook([{name:"Seguimiento",rows:data,
  widths:[46,32,19,19,19,21,22,18,23],heatmapCols:[7],
  remainingColumn:{index:4,goalIndex:2,soldIndex:3}}]);
 const name="seguimiento-objetivos-"+safeMonth+"-"+(mode==="pharmacy"?"por-farmacia":"por-promocion")+".xlsx";
 downloadBlob(blob,name);
 return {title,name};
}
