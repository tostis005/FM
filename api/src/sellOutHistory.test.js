import test from "node:test";
import assert from "node:assert/strict";
import {sellOutSegments,sellOutMonthEnd,planSellOutMonths,sellOutWarmupDelay} from "./sellOutHistory.js";

test("48 meses completos se consolidan en un único tramo",()=>{
 const months=Array.from({length:48},(_,i)=>new Date(Date.UTC(2022,i,1)).toISOString().slice(0,7));
 assert.deepEqual(sellOutSegments("2022-01-01","2024-12-31",null,null,months),[
  {from:"2022-01-01",to:"2024-12-31",cached:true,version:4}
 ]);
 assert.equal(sellOutMonthEnd("2024-02"),"2024-02-29");
});
test("usa el histórico anterior, el nuevo y los huecos sin superponer fechas",()=>{
 const legacy={lo:"2024-02-01",hi:"2024-03-31"};
 const recent={lo:"2024-06-01",hi:"2024-06-20"};
 assert.deepEqual(sellOutSegments("2024-01-10","2024-06-21",legacy,recent,["2024-03","2024-05"]),[
  {from:"2024-01-10",to:"2024-01-31"},
  {from:"2024-02-01",to:"2024-02-29",cached:true},
  {from:"2024-03-01",to:"2024-03-31",cached:true,version:4},
  {from:"2024-04-01",to:"2024-04-30"},
  {from:"2024-05-01",to:"2024-05-31",cached:true,version:4},
  {from:"2024-06-01",to:"2024-06-20",recent:true},
  {from:"2024-06-21",to:"2024-06-21"}
 ]);
});
test("un día parcial no se sustituye por las ventas de todo el mes",()=>{
 const recent={lo:"2026-12-01",hi:"2026-12-28"};
 for(const [from,to] of [["2026-12-01","2026-12-15"],["2026-12-02","2026-12-29"],["2026-12-02","2026-12-28"]])
  assert.deepEqual(sellOutSegments(from,to,null,recent,["2026-12"]),[{from,to}]);
});
test("prioriza huecos sin respaldo, respeta la cobertura y rota meses caducados",()=>{
 const months=[
  {mon:"2026-11",matches:true,age:4,legacy:true},
  {mon:"2026-10",matches:true,age:1,legacy:true},
  {mon:"2026-09",matches:false,age:null,legacy:true},
  {mon:"2026-08",matches:true,age:54},
  {mon:"2026-07",matches:null,age:null},
  {mon:"2026-06",matches:true,age:70},
  {mon:"2026-05",matches:true,age:5}
 ];
 assert.deepEqual(planSellOutMonths(months),["2026-07","2026-09","2026-11","2026-06"]);
 assert.deepEqual(planSellOutMonths(months,{limit:2}),["2026-07","2026-09"]);
 assert.equal(planSellOutMonths(months,{once:true}).length,months.length);
 assert.deepEqual(planSellOutMonths([{mon:"2026-11",matches:true,age:0}]),[]);
});
test("los meses con cambios en las farmacias se vuelven a construir",()=>{
 assert.deepEqual(planSellOutMonths([{mon:"2026-11",matches:false,age:0}]),["2026-11"]);
});

test("el precalentado continúa en diez segundos si avanzó, con pausa ante fallos",()=>{
 assert.equal(sellOutWarmupDelay({missing:44,advanced:4}),10000);
 assert.equal(sellOutWarmupDelay({missing:24,advanced:0}),120000);
 assert.equal(sellOutWarmupDelay({missing:0,advanced:4}),1800000);
});
