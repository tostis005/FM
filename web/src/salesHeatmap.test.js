import test from "node:test";
import assert from "node:assert/strict";
import {HEAT_STOPS,heatColor,heatmapHours,mergeSalesHeatmap,formatHeatAmount,heatmapWeekdayCounts,averageSalesHeatmap} from "./salesHeatmap.js";

test("los extremos cromáticos distinguen poco movimiento del pico rojo",()=>{
 assert.equal(heatColor(0),HEAT_STOPS[0]);
 assert.equal(heatColor(1),HEAT_STOPS.at(-1));
 assert.equal(heatColor(-5),HEAT_STOPS[0]);
 assert.equal(heatColor(7),HEAT_STOPS.at(-1));
 assert.notEqual(heatColor(0.4),heatColor(0.8));
});
test("tickets, unidades e importes se agregan independientemente por franja",()=>{
 const result=mergeSalesHeatmap([
  {total:5,totalUnits:12,totalSales:120.5,cells:[
   {weekday:1,hour:9,tickets:2,units:8,sales:100.5},
   {weekday:2,hour:10,tickets:3,units:4,sales:20}]},
  {total:9,totalUnits:11,totalSales:200.25,cells:[
   {weekday:1,hour:9,tickets:4,units:14,sales:230.25},
   {weekday:7,hour:21,tickets:5,units:-3,sales:-30}]}
 ]);
 assert.equal(result.total,14);
 assert.equal(result.totalUnits,23);
 assert.equal(result.totalSales,320.75);
 assert.deepEqual(result.cells,[
  {weekday:1,hour:9,tickets:6,units:22,sales:330.75},
  {weekday:2,hour:10,tickets:3,units:4,sales:20},
  {weekday:7,hour:21,tickets:5,units:-3,sales:-30}
 ]);
});
test("el importe se formatea de manera compacta y clara",()=>{
 assert.equal(formatHeatAmount(1250.2),"1.250 €");
 assert.ok(formatHeatAmount(135000).endsWith(" €"));
});
test("el mapa muestra las horas de jornada y también actividad nocturna",()=>{
 const rows=heatmapHours([{weekday:1,hour:7,tickets:1},
  {weekday:2,hour:23,tickets:3}]);
 assert.deepEqual(rows.map(x=>x.hour),[7,...Array.from({length:13},(_,i)=>9+i),23]);
 assert.equal(rows.find(x=>x.hour===21).label,"21:00–22:00");
 assert.equal(rows.at(-1).label,"23:00–00:00");
 assert.equal(heatmapHours([]).length,13);
});

test("la media usa las ocurrencias reales de cada día, incluyendo los días sin operaciones",()=>{
 const counts=heatmapWeekdayCounts("2026-10-05","2026-10-12");
 assert.deepEqual(counts,[2,1,1,1,1,1,1]);
 const cells=[
  {weekday:1,hour:9,tickets:3,units:5,sales:101.5},
  {weekday:2,hour:9,tickets:3,units:5,sales:101.5},
  {weekday:1,hour:22,tickets:1,units:1,sales:-15}
 ];
 assert.deepEqual(averageSalesHeatmap(cells,counts),[
  {weekday:1,hour:9,tickets:1.5,units:2.5,sales:50.75},
  {weekday:2,hour:9,tickets:3,units:5,sales:101.5},
  {weekday:1,hour:22,tickets:.5,units:.5,sales:-7.5}
 ]);
 assert.equal(formatHeatAmount(50.75,{average:true}),"50,75 €");
});
test("el intervalo es inclusivo, funciona con semanas parciales y cambia de año u horario",()=>{
 assert.deepEqual(heatmapWeekdayCounts("2026-10-05","2026-10-05"),[1,0,0,0,0,0,0]);
 assert.deepEqual(heatmapWeekdayCounts("2026-10-24","2026-10-26"),[1,0,0,0,0,1,1]);
 assert.deepEqual(heatmapWeekdayCounts("2023-12-25","2024-01-02"),[2,2,1,1,1,1,1]);
 assert.equal(heatmapWeekdayCounts("2024-01-01","2024-12-31").reduce((a,b)=>a+b,0),366);
 assert.deepEqual(heatmapWeekdayCounts("2026-10-12","2026-10-05"),Array(7).fill(0));
});
test("los tramos de años se suman antes de dividir y el total general no cambia",()=>{
 const parts=[
  {cells:[{weekday:1,hour:9,tickets:10,units:20,sales:100}]},
  {cells:[{weekday:1,hour:9,tickets:3,units:6,sales:30}]}
 ];
 const total=mergeSalesHeatmap(parts);
 const counts=heatmapWeekdayCounts("2023-12-25","2024-01-02");
 assert.equal(total.totalSales,130);
 assert.equal(total.total,13);
 assert.deepEqual(averageSalesHeatmap(total.cells,counts),[
  {weekday:1,hour:9,tickets:6.5,units:13,sales:65}
 ]);
});
