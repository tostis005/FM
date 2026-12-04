import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {readFullLabSales,validateLabPromotion,LAB_EXPORT_MAX_LINES,preparePromotionLabExport} from "./laboratoryExport.js";
import {buildLabSalesExcel,buildLabSalesZip,labUnitAmounts} from "./exportaciones.js";

const promotion=(id,name)=>({id,name,start:"2026-10-01",end:"2026-10-31",cns:["001474"]});
const ticket=(i)=>({
  pharmacyName:"Abadía",pharmacyCode:"ABA",sellerId:"34",
  saleId:String(i),lineId:"1",ticket:"T"+i,at:"2026-10-15T10:30:00Z",
  cn:"001474",description:"Crema facial",
  pvp:10,quantity:1,gross:10,lineDiscount:2,net:8
});
test("se recuperan todas las líneas por páginas sin quedarse solo con los 100 visibles",async()=>{
  const data=Array.from({length:1205},(_,i)=>ticket(i+1)),offsets=[];
  const lines=await readFullLabSales(promotion("A","GUM"),async filters=>{
    offsets.push(filters.offset);
    assert.equal(filters.limit,500);
    assert.equal(filters.orderBy,"at");
    assert.equal(filters.orderDir,"asc");
    return {rows:data.slice(filters.offset,filters.offset+filters.limit),total:data.length};
  });
  assert.equal(lines.length,1205);
  assert.deepEqual(offsets,[0,500,1000]);
  assert.equal(lines.at(-1).saleId,"1205");
});
test("no se permiten exportaciones incompletas ni fechas inválidas",async()=>{
  let calls=0;
  await assert.rejects(readFullLabSales({...promotion("A","GUM"),end:""},async()=>{calls++;return {rows:[],total:0}}),/fechas/);
  assert.equal(calls,0);
  await assert.rejects(readFullLabSales(promotion("A","GUM"),async()=>({total:LAB_EXPORT_MAX_LINES+1,rows:[]})),/límite/);
  let n=0;
  await assert.rejects(readFullLabSales(promotion("A","GUM"),async()=>{
    n++;return n===1?{total:600,rows:Array.from({length:500},(_,i)=>ticket(i))}:{total:600,rows:[]};
  }),/Faltan registros/);
  assert.throws(()=>validateLabPromotion({...promotion("A","GUM"),cns:[]}),/CNs/);
});
test("el Excel de laboratorio conserva pestañas Export y Hoja1",async()=>{
  const {blob,name}=await buildLabSalesExcel(promotion("P1","GUM 3x2"),[ticket(12)]);
  assert.match(name,/GUM_3x2_P1_laboratorio\.xlsx$/);
  assert.equal(blob.type,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const zip=await JSZip.loadAsync(await blob.arrayBuffer());
  const workbook=await zip.file("xl/workbook.xml").async("string");
  const sheet=await zip.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(workbook,/name="Export"/);
  assert.match(workbook,/name="Hoja1"/);
  assert.match(sheet,/<c r="A2" t="inlineStr" s="1">.*?NumeroDoc/);
  assert.match(sheet,/DescuentoLinea/);
  assert.match(sheet,/T12/);
  assert.doesNotMatch(sheet,/NOMBRE FARMACIA|VENDEDOR|IdVenta/);
  assert.match(sheet,/Establecimiento/);
  assert.match(sheet,/Abadía/);
  // 10 - 2 = 8 y el porcentaje se guarda como 0,2 con formato Excel 20 %.
  assert.match(sheet,/<c r="H3"><v>10<\/v><\/c>/);
  assert.match(sheet,/<c r="I3"><v>2<\/v><\/c>/);
  assert.match(sheet,/<c r="J3"><v>8<\/v><\/c>/);
  assert.match(sheet,/<c r="K3" s="4"><v>0\.2<\/v><\/c>/);
});
test("selección múltiple: ZIP solo un Excel por promoción, sin resumen general",async()=>{
  const promos=[promotion("X1","GUM"),promotion("X2","GUM")];
  const {blob,name}=await buildLabSalesZip(promos.map((promo,i)=>({promo,lines:[ticket(i)]})));
  assert.equal(blob.type,"application/zip");
  assert.equal(name,"laboratorios_2_promociones.zip");
  const zip=await JSZip.loadAsync(await blob.arrayBuffer());
  const files=Object.keys(zip.files).filter(f=>!zip.files[f].dir);
  assert.deepEqual(files.sort(),["GUM_X1_laboratorio.xlsx","GUM_X2_laboratorio.xlsx"]);
  for(const fn of files){
    const nested=await JSZip.loadAsync(await zip.file(fn).async("uint8array"));
    assert.ok(nested.file("xl/workbook.xml"));
  }
});

test("las devoluciones se exportan con cantidades e importes positivos",async()=>{
 const refund={...ticket(20),at:"2026-10-16T10:30:00Z",
   quantity:-2,lineDiscount:-4,net:-16,gross:null,pvp:10};
 const {blob}=await buildLabSalesExcel(promotion("RET","GUM"),[refund]);
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const sheet=await zip.file("xl/worksheets/sheet1.xml").async("string");
 const styles=await zip.file("xl/styles.xml").async("string");
 for(const row of [3,4]){
  for(const [col,value] of [["G",1],["H",10],["I",2],["J",8]])
   assert.ok(sheet.includes('<c r="'+col+row+'"><v>'+value+'</v></c>'));
  assert.ok(sheet.includes('<c r="K'+row+'" s="4"><v>0.2</v></c>'));
 }
 assert.match(styles,/numFmtId="166" formatCode="0\.00%"/);
 assert.doesNotMatch(sheet,/NOMBRE FARMACIA|VENDEDOR|IdVenta/);
});

test("una cantidad o descuento ausente no se convierte artificialmente en cero",async()=>{
 const incomplete={...ticket(21),quantity:null,lineDiscount:null,net:8,gross:null};
 const {blob}=await buildLabSalesExcel(promotion("SIN","GUM"),[incomplete]);
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const sheet=await zip.file("xl/worksheets/sheet1.xml").async("string");
 assert.doesNotMatch(sheet,/<c r="G3"/);
 assert.doesNotMatch(sheet,/<c r="H3"/);
 assert.doesNotMatch(sheet,/<c r="I3"/);
 assert.doesNotMatch(sheet,/<c r="K3"/);
 assert.match(sheet,/<c r="J3"><v>8<\/v><\/c>/);
});

test("el Excel utiliza el CN real y el artículo, no el identificador interno del ERP",async()=>{
 const line={...ticket(31),cn:"ERP-9999",nationalCode:"001474",
   articleName:"Crema facial de catálogo",description:null};
 const {blob}=await buildLabSalesExcel(promotion("CN","GUM"),[line]);
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const sheet=await zip.file("xl/worksheets/sheet1.xml").async("string");
 assert.match(sheet,/<c r="D3" t="inlineStr">.*?001474/);
 assert.match(sheet,/<c r="E3" t="inlineStr">.*?Crema facial de catálogo/);
 assert.doesNotMatch(sheet,/ERP-9999/);
});

test("el Excel solo consulta farmacias seleccionadas y rechaza datos fuera del ámbito",async()=>{
 const promo=promotion("A","GUM");
 const rows=await readFullLabSales(promo,async filters=>{
   assert.deepEqual(filters.columnFilters,{pharmacy:["1"]});
   return {total:1,rows:[{...ticket(1),pharmacyId:"1"}]};
 },()=>{},{pharmacyIds:["1"]});
 assert.equal(rows.length,1);
 await assert.rejects(readFullLabSales(promo,async()=>({
   total:1,rows:[{...ticket(2),pharmacyId:"2"}]
 }),()=>{},{pharmacyIds:["1"]}),/no seleccionadas/);
 await assert.rejects(readFullLabSales(promo,async()=>({rows:[],total:0}),()=>{},{
   pharmacyIds:[]
 }),/Selecciona farmacias/);
});

test("vendedor opcional: no altera el formato anterior si está desmarcado",async()=>{
 const {blob,name}=await buildLabSalesExcel(promotion("P1","GUM"),[
   {...ticket(1),sellerName:"María",sellerId:"34"}
 ],{includeSeller:true});
 assert.equal(name,"GUM_P1_laboratorio.xlsx");
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const sheet=await zip.file("xl/worksheets/sheet1.xml").async("string");
 assert.match(sheet,/<c r="A2" t="inlineStr" s="1">.*?VENDEDOR/);
 assert.match(sheet,/<c r="B2" t="inlineStr" s="1">.*?NumeroDoc/);
 assert.match(sheet,/<c r="A3" t="inlineStr">.*?María/);
 assert.match(sheet,/<c r="B3" t="inlineStr">.*?T1/);
 assert.match(sheet,/<c r="L3" s="4"><v>0\.2<\/v><\/c>/);
});

test("la simulación se distingue en el nombre del Excel y ZIP",async()=>{
 const promo=promotion("X9","VICHY");
 const excel=await buildLabSalesExcel(promo,[ticket(1)],{mode:"simulated"});
 assert.match(excel.name,/promociones_aplicadas_laboratorio\.xlsx$/);
 const zip=await buildLabSalesZip([{promo,lines:[ticket(1)]}],{mode:"simulated"});
 assert.match(zip.name,/promociones_aplicadas\.zip$/);
});

test("el Excel real conserva ventas sueltas y el simulado solo incluye lotes completos",async()=>{
 const promo={...promotion("FIL","Campaña 3x2"),type:"tres_por_dos",
  targets:{"1":10,"2":10}};
 const line=(saleId,pharmacyId,ticketId,qty)=>({
  ...ticket(saleId),pharmacyId,ticket:ticketId,
  quantity:qty,gross:qty*10,net:qty*10,lineDiscount:0
 });
 const records=[
  line(11,"1","T-OK",1),line(12,"1","T-OK",2),
  line(13,"1","T-INCOMPLETO",2),
  line(14,"2","T-OTRA-FARMACIA",3)
 ];
 const loader=async filters=>{
  assert.deepEqual(filters.columnFilters,{pharmacy:["1"]});
  const selected=records.filter(row=>filters.columnFilters.pharmacy.includes(row.pharmacyId));
  return {total:selected.length,rows:selected.slice(filters.offset,filters.offset+filters.limit)};
 };
 for(const mode of ["real","simulated"]){
  const result=await preparePromotionLabExport(promo,loader,{pharmacyIds:["1"],mode});
  const isReal=mode==="real";
  assert.deepEqual(new Set(result.map(row=>row.ticket)),
   isReal?new Set(["T-OK","T-INCOMPLETO"]):new Set(["T-OK"]));
  assert.equal(result.reduce((sum,row)=>sum+row.quantity,0),isReal?5:3);
  assert.equal(result.reduce((sum,row)=>sum+row.net,0),isReal?50:20);
  const {blob}=await buildLabSalesExcel(promo,result,{mode});
  const zip=await JSZip.loadAsync(await blob.arrayBuffer());
  const sheet=await zip.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(sheet,/T-OK/);
  if(isReal){
   assert.match(sheet,/T-INCOMPLETO/);
   assert.match(sheet,/<c r="A3" t="inlineStr" s="11">.*?T-OK/);
   assert.match(sheet,/<c r="A4" t="inlineStr" s="11">.*?T-OK/);
   assert.match(sheet,/<c r="A5" t="inlineStr" s="11">.*?T-OK/);
   assert.match(sheet,/<c r="A6" t="inlineStr">.*?T-INCOMPLETO/);
   assert.match(sheet,/<c r="A7" t="inlineStr">.*?T-INCOMPLETO/);
  }else assert.doesNotMatch(sheet,/T-INCOMPLETO/);
  assert.doesNotMatch(sheet,/T-OTRA-FARMACIA/);
 }
});
test("en 3x2, cuatro unidades del mismo ticket se dividen entre lote y venta normal",async()=>{
 const promo={...promotion("PART","3x2"),type:"tres_por_dos"};
 const original={...ticket(111),pharmacyId:"1",quantity:4,
  gross:40,lineDiscount:4,net:36};
 const rows=await preparePromotionLabExport(promo,async filters=>({
  rows:[original],total:1
 }),{pharmacyIds:["1"],mode:"real"});
 assert.deepEqual(rows.map(row=>({quantity:row.quantity,inPromotion:row.inPromotion})),[
  {quantity:3,inPromotion:true},{quantity:1,inPromotion:false}
 ]);
 assert.equal(rows.reduce((n,row)=>n+row.net,0),36);
 assert.equal(rows.reduce((n,row)=>n+row.lineDiscount,0),4);
 const {blob}=await buildLabSalesExcel(promo,rows,{mode:"real"});
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const xml=await zip.file("xl/worksheets/sheet1.xml").async("string");
 assert.match(xml,/<c r="A3" t="inlineStr" s="11">.*?T111/);
 assert.match(xml,/<c r="A4" t="inlineStr" s="11">.*?T111/);
 assert.match(xml,/<c r="A5" t="inlineStr" s="11">.*?T111/);
 assert.match(xml,/<c r="A6" t="inlineStr">.*?T111/);
});
test("exportar almacén usa su alias y no cambia el filtro de farmacias comerciales",async()=>{
 const promo={...promotion("ALM","Almacén 3x2"),type:"tres_por_dos"};
 const recorded=[];
 const records=[
  {...ticket(1),pharmacyId:"1",quantity:1},
  {...ticket(2),pharmacyId:"6",pharmacyName:"Almacén Central",quantity:2}
 ];
 const rows=await preparePromotionLabExport(promo,async filters=>{
  recorded.push(filters);
  const selected=records.filter(row=>filters.columnFilters.pharmacy.includes(row.pharmacyId));
  return {total:selected.length,rows:selected.slice(filters.offset,filters.offset+filters.limit)};
 },{pharmacyIds:["1"],warehouseIds:["6"],mode:"real"});
 assert.deepEqual(recorded[0].columnFilters,{pharmacy:["1","6"]});
 assert.equal(recorded[0].includeWarehouses,true);
 const {blob}=await buildLabSalesExcel(promo,rows,{
  mode:"real",establishmentNames:{"1":"Abadía","6":"Ampedia Mercantil"}
 });
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const xml=await zip.file("xl/worksheets/sheet1.xml").async("string");
 assert.match(xml,/Ampedia Mercantil/);
 assert.match(xml,/Abadía/);
});

test("almacén: descripción, PVP, bruto, descuento, neto y porcentaje en ambas hojas sin borrar nombre",async()=>{
 const promo=promotion("ALM2","Almacén");
 const lines=[{...ticket(1),pharmacyId:"6",nationalCode:"001474",articleName:"Crema facial almacén",description:"",pvp:10,quantity:2,gross:20,lineDiscount:5,net:15,discountSource:"bruto-neto"},{...ticket(2),pharmacyId:"6",nationalCode:"001474",description:"",articleName:null,pvp:null,lineDiscount:null,net:null}];
 const {blob}=await buildLabSalesExcel(promo,lines,{establishmentNames:{"6":"Ampedia Mercantil"}});
 const zip=await JSZip.loadAsync(await blob.arrayBuffer());
 const xml=await zip.file("xl/worksheets/sheet1.xml").async("string"),products=await zip.file("xl/worksheets/sheet2.xml").async("string");
 assert.match(xml,/<c r="D3"[^>]*>.*?001474/);
 assert.match(xml,/<c r="E3"[^>]*>.*?Crema facial almacén/);
 assert.match(xml,/<c r="H3"><v>10<\/v><\/c>/);
 assert.match(xml,/<c r="I3"><v>2\.5<\/v><\/c>/);
 assert.match(xml,/<c r="J3"><v>7\.5<\/v><\/c>/);
 assert.match(xml,/<c r="K3" s="4"><v>0\.25<\/v><\/c>/);
 assert.match(xml,/Ampedia Mercantil/);
 assert.match(products,/Crema facial almacén/);
 assert.match(products,/<c r="C2"><v>10<\/v><\/c>/);
});

test("simulado: mismo CN usa PVP y descripción de almacén en ambos establecimientos, sin alterar el real",async()=>{
 const promo={...promotion("CAT","20%"),type:"descuento_porcentaje",discountPercent:20};
 const reference={cn:"001474",name:"Ficha almacén",pvp:12};
 const records=[{...ticket(1),pharmacyId:"1"},
  {...ticket(2),pharmacyId:"6",pvp:5,gross:5,lineDiscount:1,net:4,description:"WAO"}];
 const loader=async filters=>({total:2,rows:records.map(row=>filters.warehouseCatalog?{...row,warehouseCatalog:reference}:row)});
 const simulated=await preparePromotionLabExport(promo,loader,{pharmacyIds:["1"],warehouseIds:["6"],mode:"simulated"});
 assert.deepEqual(simulated.map(r=>[r.pvp,r.description,r.gross,r.lineDiscount,r.net]),[[12,"Ficha almacén",12,2.4,9.6],[12,"Ficha almacén",12,2.4,9.6]]);
 const real=await preparePromotionLabExport(promo,loader,{pharmacyIds:["1"],warehouseIds:["6"],mode:"real"});
 assert.deepEqual(real.map(r=>[r.pvp,r.description,r.net]),[[10,"Crema facial",8],[5,"WAO",4]]);
 await assert.rejects(preparePromotionLabExport(promo,async()=>({total:2,rows:records}),{pharmacyIds:["1"],warehouseIds:["6"],mode:"simulated"}),/ficha de almacén/);
});

test("desglose por unidad en Excel real y simulado conserva ticket, establecimiento, PVP y totales",async()=>{
 const promo=promotion("UNITS","Desglose");
 const original={...ticket(55),pharmacyId:"6",quantity:3,gross:30,lineDiscount:10,net:20,inPromotion:true};
 for(const mode of ["real","simulated"]){
  const {blob}=await buildLabSalesExcel(promo,[original],{mode,includeSeller:true,establishmentNames:{"6":"Ampedia Mercantil"}});
  const zip=await JSZip.loadAsync(await blob.arrayBuffer());
  const xml=await zip.file("xl/worksheets/sheet1.xml").async("string");
  const productXml=await zip.file("xl/worksheets/sheet2.xml").async("string");
  const sum=col=>[3,4,5].reduce((total,i)=>{
   const match=xml.match(new RegExp('<c r="'+col+i+'"(?: [^>]*)?><v>([^<]+)</v>'));
   assert.ok(match,col+i);return total+Math.round(Number(match[1])*100);
  },0);
  assert.equal(sum("H"),300);assert.equal(sum("I"),3000);
  assert.equal(sum("J"),1000);assert.equal(sum("K"),2000);
  for(const i of [3,4,5]){
   assert.ok(xml.includes('<c r="H'+i+'"><v>1</v></c>'));
   assert.ok(xml.includes('<c r="G'+i+'"><v>10</v></c>'));
   assert.ok(xml.includes('<c r="B'+i+'" t="inlineStr"'+(mode==="real"?' s="11"':'')+'>'));
  }
  assert.equal((xml.match(/>T55</g)||[]).length,3);
  assert.equal((xml.match(/>Ampedia Mercantil</g)||[]).length,3);
  assert.equal((productXml.match(/>001474</g)||[]).length,1);
 }
 assert.equal(original.quantity,3);
});
test("desglose conserva céntimos y campos desconocidos sin inventar cantidades",()=>{
 const base={pvp:10,quantity:3,gross:30,lineDiscount:1,net:29,discountRate:1/30};
 const units=[...labUnitAmounts(base)];
 assert.equal(units.length,3);
 assert.equal(units.reduce((s,r)=>s+Math.round(r.lineDiscount*100),0),100);
 assert.equal(units.reduce((s,r)=>s+Math.round(r.net*100),0),2900);
 assert.ok(units.every(r=>Math.round(r.gross*100)===Math.round(r.lineDiscount*100)+Math.round(r.net*100)));
 const unknown=[...labUnitAmounts({...base,lineDiscount:null,net:null})];
 assert.ok(unknown.every(r=>r.lineDiscount===null&&r.net===null&&r.discountRate===null));
 for(const quantity of [null,0,1,1.5])assert.deepEqual([...labUnitAmounts({...base,quantity})],[{...base,quantity}]);
 const precise=[...labUnitAmounts({...base,gross:1.00001,lineDiscount:0.00001,net:1})];
 assert.equal(precise.reduce((s,r)=>s+Math.round(r.gross*1e6),0),1000010);
});
