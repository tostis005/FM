import test from "node:test";
import assert from "node:assert/strict";
import {employeeMonthSegments,employeeMissingPlan,employeeSnapshots,employeeMonthlyRows,createEmployeeHistory} from "./employeeHistory.js";
const today="2026-12-29";
const row=(site,date,sales,kind="total")=>({code:site,day:date,month:date.slice(0,7),sellerId:"A",sales,tickets:2,units:3,kind,family:kind==="total"?null:"Capilar"});
test("Cobertura diaria: un mes completo sirve para cualquier subrango; el mes abierto no cubre futuros días",()=>{
 const segments=employeeMonthSegments("2026-11-28","2026-12-02",today);
 const {output,missing}=employeeMissingPlan(segments,["ABA","VAL"],[
  {site:"ABA",mon:"2026-11",last_day:"2026-11-30",payload:[row("ABA","2026-11-27",9),row("ABA","2026-11-29",50)]},
  {site:"VAL",mon:"2026-11",last_day:"2026-11-30",payload:[]},
  {site:"ABA",mon:"2026-12",last_day:"2026-12-01",payload:[row("ABA","2026-12-01",80)]}
 ]);
 assert.deepEqual(output,[row("ABA","2026-11-29",50)]);
 assert.deepEqual(missing.map(({from,to,codes})=>({from,to,codes})),[{from:"2026-12-01",to:"2026-12-02",codes:["ABA","VAL"]}]);
 assert.equal(employeeMonthSegments("2026-12-01","2026-12-30",today)[0].cacheable,false);
});
test("Publicar exclusivamente cierres completos y marcar farmacia sin tickets",()=>{
 const segments=employeeMonthSegments("2026-10-15","2026-12-29",today);
 const snapshots=employeeSnapshots(segments,["ABA","VAL"],[row("ABA","2026-11-01",50),row("ABA","2026-11-01",25,"family")]);
 assert.equal(snapshots.length,4);
 assert.deepEqual(snapshots.find(r=>r.mon==="2026-11"&&r.site==="VAL").payload,[]);
 const site=snapshots.find(r=>r.mon==="2026-11"&&r.site==="ABA");
 assert.equal(site.payload.length,2);assert.equal(site.totals.length,1);
});
test("Sumar por empleado, farmacia, mes y familia conserva los PVP desconocidos",()=>{
 const r=employeeMonthlyRows([row("ABA","2026-12-01",50),row("ABA","2026-12-02",null),
  row("VAL","2026-12-02",100),row("ABA","2026-12-02",30,"family")]);
 assert.equal(r.length,3);assert.equal(r[0].sales,null);assert.equal(r[0].tickets,4);assert.equal(r[0].units,6);
 assert.equal(r[1].sales,100);assert.equal(r[2].sales,30);
});
test("Lectura persistente no recorre las ventas y sólo usa las farmacias solicitadas",async()=>{
 let raw=0;
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  assert.match(q.text,/monthly_totals/);
  assert.deepEqual(q.values,["ampedia",["ABA"],"2026-11","2026-11","2026-12","2026-11-05","2026-11-20"]);
  return {rows:[{site:"ABA",mon:"2026-11",last_day:"2026-11-30",payload:[row("ABA","2026-11-10",40)]}]};
 },async connect(){raw++;throw Error("No se esperaba origen")}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"",summarySQL:()=>"",sourceScopes:async()=>[],now:()=>today});
 const rows=await service.read({schema:"demo",tenant:"ampedia",codes:["ABA"],from:"2026-11-05",to:"2026-11-20"},false);
 assert.equal(rows[0].sales,40);assert.equal(raw,0);
});
test("Huecos consultan únicamente sus farmacias y publican incluso un mes vacío",async()=>{
 let queries=[],entries;
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  if(q.text.startsWith("INSERT")){entries=JSON.parse(q.values[2]);return {}}
  return {rows:[{site:"ABA",mon:"2026-11",last_day:"2026-11-30",payload:[row("ABA","2026-11-10",40)]}]};
 },async connect(){return {async query(q){if(typeof q==="string")return {};queries.push(q);return {rows:[]}},release(){}}}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",summarySQL:()=>"summary",sourceScopes:async()=>[],now:()=>today});
 const rows=await service.read({schema:"demo",tenant:"ampedia",codes:["VAL","ABA"],from:"2026-11-01",to:"2026-11-30"});
 assert.deepEqual(queries[0].values,["2026-11-01","2026-11-30",["VAL"],"ampedia"]);
 assert.deepEqual(entries,[{site:"VAL",mon:"2026-11",last_day:"2026-11-30",payload:[],totals:[],monthly:[],monthly_totals:[]}]);
 assert.equal(rows.length,1);
});

test("Los meses completos usan totales reducidos sin reenviar las filas diarias",()=>{
 const segments=employeeMonthSegments("2026-11-01","2026-11-30",today);
 const snapshot=employeeSnapshots(segments,["ABA"],[row("ABA","2026-11-01",50),row("ABA","2026-11-30",75)])[0];
 assert.equal(snapshot.monthly.length,1);
 const plan=employeeMissingPlan(segments,["ABA"],[{site:"ABA",mon:"2026-11",last_day:"2026-11-30",whole:true,payload:snapshot.monthly}]);
 assert.equal(plan.missing.length,0);assert.equal(plan.output[0].sales,125);assert.equal(plan.output[0].tickets,4);
});

test("El histórico de categorías acota cada consulta a dos meses sin omitir días ni farmacias",()=>{
 const segments=employeeMonthSegments("2026-07-15","2026-12-20",today);
 const {missing}=employeeMissingPlan(segments,["ABA","VAL"],[],2);
 assert.deepEqual(missing.map(({from,to,codes})=>({from,to,codes})),[
  {from:"2026-07-15",to:"2026-08-31",codes:["ABA","VAL"]},
  {from:"2026-09-01",to:"2026-10-31",codes:["ABA","VAL"]},
  {from:"2026-11-01",to:"2026-12-20",codes:["ABA","VAL"]}
 ]);
});
test("La consulta sin caché también respeta el límite del tramo",async()=>{
 const calls=[];
 const pool={async query(){throw Error("sin caché")},async connect(){return {async query(q){if(typeof q==="string")return {};calls.push(q.values);return {rows:[]}},release(){}}}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",summarySQL:()=>"summary",sourceScopes:async()=>[],now:()=>today,maxMonthsPerQuery:2,logger:{warn(){}}});
 await service.read({schema:"demo",tenant:"ampedia",codes:["ABA"],from:"2026-07-01",to:"2026-11-30"});
 assert.deepEqual(calls.map(v=>v.slice(0,2)),[["2026-07-01","2026-08-31"],["2026-09-01","2026-10-31"],["2026-11-01","2026-11-30"]]);
});


test("Totales reutilizan cierres de categorías y sólo consultan el resumen ligero para los huecos",async()=>{
 const fallback=[];
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  return {rows:[{site:"ABA",mon:"2026-11",last_day:"2026-11-30",whole:true,payload:[row("ABA","2026-11-02",40)]}]};
 },async connect(){throw Error("No debe ejecutar la consulta pesada")}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",summarySQL:()=>"summary",sourceScopes:async()=>[],now:()=>today,
  summaryFallback:async s=>{fallback.push(s);return [row("VAL","2026-11-02",80)]}});
 const rows=await service.read({schema:"demo",tenant:"ampedia",codes:["ABA","VAL"],from:"2026-11-01",to:"2026-11-30"},false);
 assert.deepEqual(fallback.map(s=>s.codes),[["VAL"]]);
 assert.deepEqual(rows.map(r=>r.sales),[40,80]);
});

test("Un rango breve sin cierre se reutiliza sin volver a recorrer las ventas",async()=>{
 let calls=0;
 const pool={async query(q){if(q.text.startsWith("CREATE"))return {};return {rows:[]}},
  async connect(){return {async query(q){if(typeof q==="string")return {};calls++;return {rows:[row("ABA","2026-11-12",40)]}},release(){}}}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",summarySQL:()=>"summary",sourceScopes:async()=>[],now:()=>today});
 const scope={schema:"demo",tenant:"ampedia",codes:["ABA"],from:"2026-11-12",to:"2026-11-12"};
 assert.deepEqual(await service.read(scope),await service.read(scope));
 assert.equal(calls,1);
});

test("El precalentamiento de categorías consulta únicamente las farmacias que necesitan actualización",async()=>{
 const calls=[];
 const pool={async query(q){
  if(typeof q==="string"||q.text.startsWith("CREATE")||q.text.startsWith("INSERT"))return {};
  return {rows:[{site:"ABA",mon:"2026-12",last_day:today,age:1}]};
 },async connect(){return {async query(q){if(typeof q==="string")return {};calls.push(q.values);return {rows:[]}},release(){}}}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",summarySQL:()=>"summary",sourceScopes:async()=>[{schema:"demo",slug:"ampedia",farms:[{code:"ABA"},{code:"VAL"}]}],now:()=>today,logger:{info(){},warn(){}}});
 assert.equal(await service.warm(),true);
 assert.deepEqual(calls,[["2026-12-01",today,["VAL"],"ampedia"]]);
});

test("Lectura conjunta de cierres devuelve sólo los huecos por farmacia sin tocar ventas",async()=>{
 let pending;
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  return {rows:["ABA","VAL"].map(site=>({site,mon:"2026-10",last_day:"2026-10-31",whole:true,
   payload:employeeMonthlyRows([row(site,"2026-10-02",25)])})).concat(
   {site:"VAL",mon:"2026-11",last_day:"2026-11-30",whole:true,payload:[]})};
 },async connect(){assert.fail("Sin consulta al ERP")}};
 const service=createEmployeeHistory(pool,{now:()=>today,maxMonthsPerQuery:2,refreshUnlinkedCategories:true});
 const scope={schema:"demo",tenant:"ampedia",codes:["ABA","VAL"],from:"2026-10-01",to:"2026-11-30"};
 const result=await service.read(scope,true,{cachedOnly:true,onMissing:parts=>{pending=parts}});
 assert.equal(result.length,2);
 assert.deepEqual(pending.map(p=>[p.from,p.to,p.codes]),[["2026-11-01","2026-11-30",["ABA"]]]);
 assert.equal(await service.read(scope,true,{cachedOnly:true}),null);
});

test("Comparativa parcial publica un cierre reutilizable sin incluir días ajenos",async()=>{
 let entry,reads=0;
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  if(q.text.startsWith("INSERT")){[entry]=JSON.parse(q.values[2]);return {}}
  return {rows:entry?[{...entry,whole:true,payload:entry.monthly}]:[]};
 },async connect(){return {async query(q){
  if(typeof q==="string")return {};
  reads++;
  assert.deepEqual(q.values.slice(0,2),["2026-11-01","2026-11-30"]);
  return {rows:[row("ABA","2026-11-01",10),row("ABA","2026-11-11",20),row("ABA","2026-11-30",30)]};
 },release(){}}}};
 const service=createEmployeeHistory(pool,{now:()=>today,detailSQL:()=>"detail",refreshUnlinkedCategories:true});
 const scope={schema:"demo",tenant:"ampedia",codes:["ABA"],from:"2026-11-05",to:"2026-11-18"};
 assert.equal((await service.read(scope))[0].sales,20);
 assert.equal(entry.last_day,"2026-11-30");
 assert.equal((await service.read({...scope,from:"2026-11-01",to:"2026-11-30"},true,{cachedOnly:true}))[0].sales,60);
 assert.equal(reads,1);
});

test("El precálculo reduce el lote cuando excede el tiempo de consulta",async()=>{
 const calls=[];
 const pool={async query(){return {rows:[]}},async connect(){return {async query(q){
  if(typeof q==="string")return {};
  calls.push(q.values[2]);
  if(calls.length===1)throw Object.assign(Error("timeout"),{code:"57014"});
  return {rows:[]};
 },release(){}}}};
 const service=createEmployeeHistory(pool,{now:()=>today,detailSQL:()=>"detail",logger:{warn(){},info(){}},
  sourceScopes:async()=>[{slug:"ampedia",schema:"demo",farms:[{code:"ABA"},{code:"VAL"}]}]});
 assert.equal(await service.warm(),false);
 assert.equal(await service.warm(),true);
 assert.deepEqual(calls,[["ABA","VAL"],["ABA"]]);
});


test("Preparar devuelve enseguida y deduplica los cierres por farmacia, incluso si la consulta está bloqueada",async()=>{
 const entries=new Map(),calls=[];
 let finish;
 const gate=new Promise(r=>{finish=r});
 const pool={
  async query(q){
   if(q.text.startsWith("CREATE"))return {};
   if(q.text.startsWith("INSERT")){
    for(const item of JSON.parse(q.values[2]))entries.set(item.site,item);
    return {};
   }
   return {rows:[...entries.values()].map(item=>({...item,whole:true,payload:item.monthly}))};
  },
  async connect(){return {async query(q){
   if(typeof q==="string")return {};
   calls.push(q.values);await gate;
   return {rows:[row(q.values[2][0],"2026-11-11",35)]};
  },release(){}}}
 };
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",now:()=>today,persistentClosed:true});
 const scope={schema:"demo",tenant:"ampedia",codes:["ABA","VAL"],from:"2026-11-01",to:"2026-11-30"};
 assert.deepEqual(await service.prepare(scope),{missing:2,failed:0});
 assert.deepEqual(await service.prepare(scope),{missing:2,failed:0});
 finish();
 for(let i=0;i<20&&entries.size!==2;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(entries.size,2);
 const complete=await service.prepare(scope);
 assert.equal(complete.rows.length,2);
 assert.equal(complete.rows.reduce((n,r)=>n+r.sales,0),70);
 assert.deepEqual(calls.map(v=>v[2]),[["ABA"],["VAL"]]);
});

test("Preparación divide por días si el mes excede el límite y conserva el cierre completo",async()=>{
 let entry;const ranges=[];
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  if(q.text.startsWith("INSERT")){[entry]=JSON.parse(q.values[2]);return {}}
  return {rows:entry?[{...entry,whole:true,payload:entry.monthly}]:[]};
 },async connect(){return {async query(q){
  if(typeof q==="string")return {};
  ranges.push(q.values.slice(0,2));
  if(ranges.length===1)throw Object.assign(Error("timeout"),{code:"57014"});
  return {rows:[row("ABA",q.values[0],20)]};
 },release(){}}}};
 const service=createEmployeeHistory(pool,{detailSQL:()=>"detail",now:()=>today,persistentClosed:true});
 const scope={schema:"demo",tenant:"ampedia",codes:["ABA"],from:"2026-11-01",to:"2026-11-30"};
 assert.equal((await service.prepare(scope)).missing,1);
 for(let i=0;i<20&&!entry;i++)await new Promise(r=>setTimeout(r,5));
 assert.deepEqual(ranges,[["2026-11-01","2026-11-30"],["2026-11-01","2026-11-15"],["2026-11-16","2026-11-30"]]);
 assert.equal(entry.monthly[0].sales,40);
 assert.equal((await service.prepare(scope)).rows[0].tickets,4);
});

test("Los cierres mensuales persistentes no vencen aunque haya pasado el plazo de refresco",async()=>{
 const pool={async query(q){
  if(q.text.startsWith("CREATE"))return {};
  assert.match(q.text,/mon<>\$5 AND true/);
  return {rows:[{site:"ABA",mon:"2026-10",last_day:"2026-10-31",whole:true,payload:[row("ABA","2026-10-10",42)]}]};
 },async connect(){assert.fail("No volver a consultar las ventas de un cierre existente")}};
 const service=createEmployeeHistory(pool,{now:()=>today,persistentClosed:true});
 assert.equal((await service.prepare({schema:"demo",tenant:"ampedia",codes:["ABA"],from:"2026-10-01",to:"2026-10-31"})).rows[0].sales,42);
});
