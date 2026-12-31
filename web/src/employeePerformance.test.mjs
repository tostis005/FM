import test from "node:test";
import assert from "node:assert/strict";
import {performanceRows,summary,employeeTotals,employeeKey,categoryMatrix,categoryRanks,employeeEvolution,previousYear,difference,growth,compareEmployees,comparisonSummary,orderCategories,selectCategories,categoryComparison,categoryLinkWarning,scopedEmployeeRecords,filterEmployeeRecords,reportCategoryComparison,reportComparisonSummary,categoryMatrixSummary,employeeBenchmarks,employeeBenchmarkSummary,employeeSegmentSummary} from "./employeePerformance.js";

test("Peso por farmacia, códigos repetidos y medias ponderadas",()=>{
 const rows=performanceRows([
  {pharmacyId:1,sellerId:"1",sales:90,units:6,tickets:3},
  {pharmacyId:1,sellerId:null,sales:10,units:1,tickets:1},
  {pharmacyId:2,sellerId:"1",sales:70,units:7,tickets:1}
 ]);
 assert.deepEqual(rows.map(r=>r.share),[90,10,100]);
 assert.equal(rows[1].name,"Sin vendedor");
 assert.equal(rows[0].average,30);
 assert.equal(rows[0].unitsPerTicket,2);
 assert.equal(summary(rows).average,34);
 assert.equal(summary(rows).unitsPerTicket,2.8);
 assert.equal(summary(rows.slice(0,2)).average,25);
});
test("PVP incompleto, devoluciones y divisores a cero",()=>{
 const rows=performanceRows([
  {pharmacyId:1,sales:null,units:2,tickets:1},
  {pharmacyId:1,sales:50,units:3,tickets:1},
  {pharmacyId:2,sales:-20,units:-1,tickets:1},
  {pharmacyId:2,sales:20,units:1,tickets:1}
 ]);
 assert.equal(summary(rows).sales,null);
 assert.equal(rows[0].average,null);
 assert.equal(rows[2].average,-20);
 assert.ok(rows.every(r=>r.share===null));
 assert.equal(summary([]).unitsPerTicket,null);
});

test("Familias mixtas no duplican tickets globales y los códigos se mantienen por farmacia",()=>{
 const base={pharmacyId:1,pharmacy:"Centro",sellerId:"12",month:"2026-01",sales:60,units:4,tickets:2};
 const records=[{...base,kind:"total"},{...base,kind:"family",family:"Capilar",sales:25},
  {...base,kind:"family",family:"Dental",sales:35},{...base,kind:"total",month:"2026-02",sales:120,tickets:3},
  {...base,kind:"total",pharmacyId:2,pharmacy:"Otra",sales:30,tickets:1}];
 const rows=employeeTotals(records);
 assert.equal(rows.length,2);
 assert.equal(rows[0].tickets,5);
 assert.equal(rows[0].average,36);
 assert.equal(categoryMatrix(records).rows[0].categories.Capilar.sales,25);
 const period={valid:true,from:"2026-01-01",to:"2026-03-31"};
 const prior=[{...base,kind:"total",month:"2025-01",sales:40}];
 assert.deepEqual(employeeEvolution(records,prior,period,employeeKey(base)).map(r=>[r.current,r.previous]),[[30,20],[40,null],[null,null]]);
 assert.equal(previousYear({valid:true,from:"2024-02-29",to:"2024-02-29"}).from,"2023-02-28");
 assert.equal(difference(null,4),null);
});
test("PVP incompleto en un mes no se convierte en cero",()=>{
 const row={kind:"total",pharmacyId:1,sellerId:"1",sales:null,tickets:1,units:1};
 assert.equal(employeeTotals([row,{...row,sales:30}])[0].average,null);
});

test("La matriz ERP usa categorías importadas, agrupa meses y colorea los puestos por columna",()=>{
 const rec=(id,site,kind,family,sales,month="2026-01")=>({sellerId:id,pharmacyId:site,pharmacy:"Farmacia "+site,kind,family,sales,tickets:1,units:1,month});
 const records=[
  ...[["1",1],["2",1],["3",1],["1",2],["",1],["4",1],["5",1]].map(([id,site])=>rec(id,site,"total",null,100)),
  rec("1",1,"category","DENTAL",50),rec("1",1,"category","DENTAL",50,"2026-02"),
  rec("2",1,"category","DENTAL",90),rec("3",1,"category","DENTAL",90),
  rec("1",2,"category","DENTAL",80),rec("",1,"category","DENTAL",999),
  rec("4",1,"category","DENTAL",0),rec("5",1,"category","DENTAL",null),
  rec("2",1,"category","CAPILAR",20),rec("1",1,"category","CAPILAR",10),
  rec("1",1,"family","NO ES CATEGORÍA",200)
 ];
 const {families,rows}=categoryMatrix(records,"category");
 assert.deepEqual(families,["CAPILAR","DENTAL"]);
 const ranks=categoryRanks(rows,families);
 const rank=(id,site,category)=>ranks.get(category).get(employeeKey({sellerId:id,pharmacyId:site}));
 assert.equal(rank("1",1,"DENTAL"),1);
 assert.equal(rank("2",1,"DENTAL"),2);
 assert.equal(rank("3",1,"DENTAL"),2);
 assert.equal(rank("1",2,"DENTAL"),3);
 assert.equal(rank("",1,"DENTAL"),undefined);
 assert.equal(rank("4",1,"DENTAL"),undefined);
 assert.equal(rank("5",1,"DENTAL"),undefined);
 assert.equal(rank("2",1,"CAPILAR"),1);
 assert.equal(rank("1",1,"CAPILAR"),2);
});

test("Compara empleados de ambos períodos sin cruzar códigos entre farmacias y calcula medias ponderadas",()=>{
 const a=[{pharmacyId:1,sellerId:"7",sales:120,tickets:4,units:8,average:30},
  {pharmacyId:2,sellerId:"7",sales:50,tickets:1,units:3,average:50}];
 const b=[{pharmacyId:1,sellerId:"7",sales:100,tickets:5,units:10,average:20},
  {pharmacyId:2,sellerId:"8",sales:20,tickets:1,units:1,average:20}];
 const rows=compareEmployees(a,b);
 assert.equal(rows.length,3);
 assert.equal(rows[0].salesGrowth,20);
 assert.equal(rows[0].averageChange,10);
 assert.equal(rows[1].salesPrior,null);
 assert.equal(rows[2].sales,null);
 assert.equal(compareEmployees(a,b,true).length,2);
 const totals=comparisonSummary(rows);
 assert.equal(totals.average,34);
 assert.equal(totals.averagePrior,20);
 assert.equal(totals.sales,170);
 assert.equal(totals.salesPrior,120);
 assert.equal(growth(0,100),-100);
 assert.equal(growth(50,0),null);
 assert.equal(growth(null,100),null);
});
test("Todas las categorías principales devueltas por el servidor se muestran, conservando el orden del Excel",()=>{
 assert.deepEqual(orderCategories(["NUTRICIÓN","DENTAL","Ortopedia - Botiquín","CORPORAL","Dermocosmética","CAPILAR","INFANTIL","COMPLEMENTOS ORALES"]),
  ["Dermocosmética","CAPILAR","CORPORAL","INFANTIL","Ortopedia - Botiquín","DENTAL","COMPLEMENTOS ORALES","NUTRICIÓN"]);
 assert.deepEqual(orderCategories(["Otra categoría principal"]),["Otra categoría principal"]);
});
test("Comparativa de ventas de categorías individuales y globales sin mezclar familias",()=>{
 const a={pharmacyId:1,sellerId:"7",kind:"category",family:"DENTAL",sales:80,tickets:4,units:4};
 const actual=[a,{...a,pharmacyId:2,sales:20,tickets:1},{...a,kind:"family",sales:999}];
 const prior=[{...a,sales:40,tickets:2}];
 const global=categoryComparison(actual,prior)[0];
 assert.equal(global.sales,100);
 assert.equal(global.growth,150);
 assert.equal(global.average,20);
 const individual=categoryComparison(actual,prior,{key:employeeKey(a)})[0];
 assert.equal(individual.sales,80);
 assert.equal(individual.growth,100);
 assert.equal(categoryComparison(actual,[])[0].priorSales,null);
 const individualOther=categoryComparison(actual,prior,{key:employeeKey({...a,pharmacyId:2})})[0];
 assert.equal(individualOther.growth,null);
});

test("El maestro aporta todas las columnas, incluso sin ventas, y distingue cero de PVP desconocido",()=>{
 const base={pharmacyId:1,sellerId:"7",sales:80,tickets:4,units:4};
 const catalog=[{pharmacyId:1,categoryId:"2",name:"DENTAL"},{pharmacyId:1,categoryId:"3",name:"SIN VENTAS"},
  {pharmacyId:2,categoryId:"4",name:"CAPILAR"}];
 const actual=[{...base,kind:"total"},{...base,kind:"category",family:"DENTAL",sales:null},
  {...base,kind:"category",family:"ANTIGUA",sales:100}];
 const {families,rows}=categoryMatrix(actual,"category",catalog);
 assert.deepEqual(families,["CAPILAR","DENTAL","SIN VENTAS"]);
 assert.equal(rows[0].categories["SIN VENTAS"].sales,0);
 assert.equal(rows[0].categories.DENTAL.sales,null);
 assert.equal(rows[0].categories.CAPILAR,undefined);
 assert.equal(rows[0].categories.ANTIGUA,undefined);
 assert.equal(categoryRanks(rows,families).get("SIN VENTAS").size,0);
 assert.deepEqual(categoryMatrix([],"category",catalog).families,families);
 assert.deepEqual(categoryMatrix(actual,"category",[]).families,[]);
 const comp=categoryComparison(actual,[],{catalog,priorCatalog:catalog});
 assert.equal(comp.find(r=>r.name==="SIN VENTAS").sales,0);
 assert.equal(comp.find(r=>r.name==="SIN VENTAS").priorSales,0);
 assert.equal(comp.find(r=>r.name==="DENTAL").sales,null);
 assert.equal(comp.find(r=>r.name==="ANTIGUA"),undefined);
 const individual=categoryComparison(actual,[],{key:employeeKey(base),catalog,priorCatalog:catalog,priorReady:false});
 assert.deepEqual(individual.map(r=>r.name),["DENTAL","SIN VENTAS"]);
 assert.equal(individual[1].priorSales,null);
});

test("Un filtro de columnas obsoleto no oculta el catálogo de otra farmacia",()=>{
 assert.deepEqual(selectCategories(["CAPILAR","DENTAL"],["ANTIGUA"]),["CAPILAR","DENTAL"]);
 assert.deepEqual(selectCategories(["CAPILAR","DENTAL"],["DENTAL"]),["DENTAL"]);
});

 test("Las ventas se cruzan por ID principal aun si cambia el nombre y los cruces vacíos no son cero",()=>{
 const base={pharmacyId:1,sellerId:"7",sales:80,tickets:4,units:4};
 const catalog=[{pharmacyId:1,categoryId:"2",name:"DENTAL"},{pharmacyId:1,categoryId:"3",name:"CAPILAR"}];
 const totals=[{...base,kind:"total"}],linked=[...totals,{...base,kind:"category",categoryId:"2",family:"NOMBRE ANTIGUO"}];
 assert.equal(categoryMatrix(linked,"category",catalog).rows[0].categories.DENTAL.sales,80);
 assert.equal(categoryComparison(linked,totals,{catalog,priorCatalog:catalog}).find(r=>r.name==="DENTAL").priorSales,null);
 assert.equal(categoryLinkWarning(linked,catalog),false);
 assert.equal(categoryLinkWarning(totals,catalog),true);
 assert.equal(categoryMatrix(totals,"category",catalog).rows[0].categories.DENTAL,undefined);
 assert.equal(categoryComparison(totals,[],{catalog,priorCatalog:catalog}).find(r=>r.name==="DENTAL").sales,null);
});

test("Agrupa sólo variantes tipográficas equivalentes, manteniendo IDs locales",()=>{
 const catalog=[{pharmacyId:1,categoryId:"409",name:"01.DÉRMOCOSMÉTICA"},{pharmacyId:2,categoryId:"31",name:"DERMOCOSMETICA"}];
 const base={sellerId:"1",sellerName:"Empleado",pharmacy:"Farmacia",month:"2026-01",tickets:1,sales:20,units:1};
 const records=catalog.flatMap(c=>[{...base,pharmacyId:c.pharmacyId,kind:"total"},{...base,pharmacyId:c.pharmacyId,kind:"category",categoryId:c.categoryId,family:c.name}]);
 const matrix=categoryMatrix(records,"category",catalog);
 assert.deepEqual(matrix.families,["DERMOCOSMETICA"]);
 assert.equal(matrix.rows.length,2);
 assert.ok(matrix.rows.every(r=>r.categories.DERMOCOSMETICA.sales===20));
 assert.equal(categoryComparison(records,records,{catalog,priorCatalog:catalog})[0].sales,40);
 const ambiguous=[...catalog,{pharmacyId:1,categoryId:"410",name:"DERMOCOSMETICA"}];
 assert.equal(categoryMatrix(records,"category",ambiguous).families.length,2);
});

test("Filtro global de un grupo usa tickets reales y ratios ponderados, no suma tickets de categorías",()=>{
 const row=(sellerId,kind,family,sales,tickets,categoryId)=>({pharmacyId:1,pharmacy:"Centro",sellerId,sellerName:sellerId,month:"2026-01",kind,family,sales,tickets,units:tickets,categoryId});
 const records=[row("a","total",null,100,3),row("b","total",null,80,2),
  row("a","category","DENTAL",60,2,"d"),row("a","category","CAPILAR",40,2,"c"),row("b","category","DENTAL",80,2,"d")];
 const catalog=[{pharmacyId:1,categoryId:"d",name:"DENTAL"},{pharmacyId:1,categoryId:"c",name:"CAPILAR"}];
 const all=employeeTotals(scopedEmployeeRecords(records,{catalog}));
 assert.equal(summary(all).tickets,5);assert.equal(summary(all).average,36);
 const dental=employeeTotals(scopedEmployeeRecords(records,{catalog,group:"DENTAL"}));
 assert.equal(summary(dental).tickets,4);assert.equal(summary(dental).sales,140);assert.equal(summary(dental).average,35);
 const key=employeeKey(dental[0]),filtered=filterEmployeeRecords(dental,[key]);
 assert.equal(summary(filtered).sales,60);assert.equal(summary(filtered).average,30);
 const totals=reportComparisonSummary(compareEmployees(filtered,[]),dental,[],true);
 assert.equal(totals.share,60/140*100);assert.equal(totals.salesPrior,0);assert.equal(totals.ticketsPrior,0);
 const chart=employeeEvolution(filterEmployeeRecords(scopedEmployeeRecords(records,{catalog,group:"DENTAL"}),[key]),[],{valid:true,from:"2026-01-01",to:"2026-01-31"},null,"sales");
 assert.equal(chart[0].current,60);
 const growthRows=reportCategoryComparison(records,[],{kind:"category",catalog,priorCatalog:catalog,groups:["DENTAL","CAPILAR"],keys:[key],priorReady:true});
 assert.equal(growthRows[0].sales,60);assert.equal(growthRows[0].tickets,2);assert.equal(growthRows[1].sales,40);
 const matrix=categoryMatrix(records,"category",catalog);
 assert.equal(categoryMatrixSummary(matrix.rows,["DENTAL","CAPILAR"]).categories.CAPILAR.sales,40);
});
test("Si falta clasificación en una farmacia el total filtrado es desconocido, no cero ni parcial",()=>{
 const row=(pharmacyId,kind,family,sales,categoryId)=>({pharmacyId,sellerId:"1",month:"2026-01",kind,family,sales,tickets:1,units:1,categoryId});
 const records=[row(1,"total",null,50),row(2,"total",null,30),row(1,"category","DENTAL",50,"d")];
 const catalog=[{pharmacyId:1,categoryId:"d",name:"DENTAL"},{pharmacyId:2,categoryId:"d",name:"DENTAL"}];
 const scoped=employeeTotals(scopedEmployeeRecords(records,{catalog,group:"DENTAL"}));
 assert.equal(scoped[1].sales,null);assert.equal(summary(scoped).sales,null);
 assert.equal(categoryMatrixSummary(categoryMatrix(records,"category",catalog).rows,["DENTAL"]).categories.DENTAL.sales,null);
});

test("La matriz permite ticket medio ponderado y operaciones sin sumar medias ni alterar el ranking de ventas",()=>{
 const rows=[{pharmacyId:1,sellerId:"a",categories:{DENTAL:{sales:100,tickets:10,units:15,average:10}}},{pharmacyId:1,sellerId:"b",categories:{DENTAL:{sales:50,tickets:2,units:3,average:25}}}];
 const total=categoryMatrixSummary(rows,["DENTAL"]).categories.DENTAL;
 assert.equal(total.sales,150);assert.equal(total.tickets,12);assert.equal(total.average,12.5);
 assert.equal(categoryRanks(rows,["DENTAL"]).get("DENTAL").get(employeeKey(rows[0])),1);
 assert.equal(categoryRanks(rows,["DENTAL"],"average").get("DENTAL").get(employeeKey(rows[1])),1);
 const unknown=categoryMatrixSummary([...rows,{categories:{DENTAL:{sales:null,tickets:1,units:1}}}],["DENTAL"]).categories.DENTAL;
 assert.equal(unknown.sales,null);assert.equal(unknown.average,null);assert.equal(unknown.tickets,13);
});
test("Referencias de farmacia y conjunto conservan toda la población y ponderan tickets",()=>{
 const current=performanceRows([
  {pharmacyId:1,sellerId:"a",sales:100,tickets:2,units:3},
  {pharmacyId:1,sellerId:"b",sales:90,tickets:6,units:7},
  {pharmacyId:2,sellerId:"a",sales:20,tickets:2,units:3}
 ]);
 const prior=performanceRows([{pharmacyId:1,sellerId:"a",sales:80,tickets:4,units:6}]);
 const selected=compareEmployees([current[0]],prior);
 const [row]=employeeBenchmarks(selected,current,prior,true);
 assert.equal(row.pharmacyAverage,190/8);assert.equal(row.pharmacyTickets,8);assert.equal(row.groupAverage,21);
 assert.equal(row.pharmacyAveragePrior,20);
 const total=employeeBenchmarkSummary([row],current,prior,true);
 assert.equal(total.sales,100);assert.equal(total.average,50);assert.equal(total.pharmacyAverage,190/8);
 assert.equal(total.groupAverage,21);assert.equal(total.pharmacyTickets,8);
 assert.equal(employeeBenchmarks(selected,current,[],false)[0].pharmacyAveragePrior,null);
});


test("Tickets medios por segmento ponderados, filtro de categoría y empleado, sin duplicar el consolidado",()=>{
 const a={pharmacyId:1,sellerId:"1",units:1}, b={pharmacyId:2,sellerId:"1",units:1};
 const rows=[
  {...a,kind:"total",sales:35,tickets:1},
  {...a,kind:"segment",family:"MEDICACION",sales:20,tickets:1},
  {...a,kind:"segment",family:"PARAFARMACIA",sales:10,tickets:1},
  {...a,kind:"segment",family:"SIN_DETERMINAR",sales:5,tickets:1},
  {...a,kind:"category_segment",categoryId:"10",family:"MEDICACION",sales:8,tickets:1},
  {...a,kind:"category_segment",categoryId:"10",family:"PARAFARMACIA",sales:10,tickets:1},
  {...b,kind:"segment",family:"MEDICACION",sales:100,tickets:5}
 ];
 const keys=[employeeKey(a)], catalog=[{pharmacyId:1,categoryId:"10",name:"DENTAL"}];
 const s=employeeSegmentSummary(rows,catalog,"",keys,rows.filter(r=>r.kind==="total"));
 assert.equal(s.MEDICACION.average,20);
 assert.equal(s.PARAFARMACIA.average,10);
 assert.equal(s.unclassified,true);
 assert.equal(employeeTotals(rows)[0].average,35);
 const selected=employeeSegmentSummary(rows,catalog,"DENTAL",keys,[]);
 assert.equal(selected.MEDICACION.average,8);
 assert.equal(selected.PARAFARMACIA.average,10);
 assert.equal(selected.unclassified,false);
 const empty=employeeSegmentSummary(rows,catalog,"",[],[]);
 assert.equal(empty.MEDICACION.average,null);
});
