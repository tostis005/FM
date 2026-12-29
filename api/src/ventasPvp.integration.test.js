import {createRetailDashboard} from "./dashboardPvp.js";
import {retailLines} from "./retailSales.js";
import {loadSalesBasis} from "./salesAmounts.js";
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {buildDashboardMonthSQL} from "./dashboardConsolidations.js";
import {buildSalesTotalsSql} from "./salesTotals.js";
import {buildSalesTicketHeatmapSQL} from "./salesOverview.js";
import {buildSalesSummarySql} from "./salesSummary.js";
import {buildSalesDetailSQL} from "./salesDetail.js";
import {setupSalesLaboratories,startSellOutHistory,sellOutSegments} from "./salesLaboratories.js";

// Base vacía y desechable exclusivamente. Nunca conectar al ERP.
test("PVP en vistas, cierres, tickets, detalle y Sell Out", {skip:!process.env.PVP_TEST_DB_URL},async()=>{
 const db=new pg.Pool({connectionString:process.env.PVP_TEST_DB_URL});
 const run=async(sql,args)=>(await db.query(sql,args)).rows;
 const migrate=async name=>run(await readFile(new URL("./migrations/"+name+".sql",import.meta.url),"utf8"));
 try{
  await run(`CREATE SCHEMA farmetrica; CREATE SCHEMA ejemplo;
   CREATE TABLE farmetrica.clientes(slug text PRIMARY KEY,esquema_datos text);
   INSERT INTO farmetrica.clientes VALUES ('test','ejemplo');
   CREATE TABLE farmetrica.farmacias(id int PRIMARY KEY,cliente_slug text,codigo_origen text,tipo_establecimiento text,nombre text);
   INSERT INTO farmetrica.farmacias VALUES (1,'test','AA'),(2,'test','BB');
   CREATE TABLE farmetrica.proveedores_maestro(cliente_slug text,codigo_origen text,ignorar_informes boolean,PRIMARY KEY(cliente_slug,codigo_origen));
   CREATE TABLE farmetrica.proveedores_unificados_alias(cliente_slug text,codigo_origen text,proveedor_id int,farmacia_codigo text);
   CREATE TABLE farmetrica.proveedores_unificados(cliente_slug text,id int,clase text);
   CREATE TABLE farmetrica.nomenclator_presentaciones(cn text,laboratorio text,laboratorio_titular text,laboratorio_comercializador text);
   CREATE TABLE ejemplo.articulos(farmacia_codigo text,origen_id text,codigo_nacional text,nombre text,laboratorio text,marca text,sincronizado_en timestamp,pmc numeric,pvp numeric,familia text);
   INSERT INTO ejemplo.articulos VALUES ('AA','p','123456','Producto','Lab','Marca',now(),2,100,'Familia');`);
  for(const file of ["015_cache_analitica_ventas","016_modelo_documental","018_lectura_documental",
    "021_traspasos_salientes","038_dashboard_consolidados_mensuales","039_dashboard_consolidados_diarios",
    "061_dashboard_consolidados_anuales","062_ventas_panorama_mensual","080_ventas_origen"])await migrate(file);
  await run(`INSERT INTO farmetrica.dashboard_consolidados_mensuales(cliente_slug,farmacia_id,mes,fuente,importe)
    VALUES ('test',1,'2026-01-01','ventas',99),('test',1,'2026-01-01','compras',50);
   INSERT INTO ejemplo.fm_ventas_cabeceras(farmacia_codigo,sistema_origen,documento_id,fecha,lineas_completas,descuento_global)
    VALUES ('AA','erp','1','2026-01-10',true,3),('BB','erp','1','2025-01-10',true,0);
   INSERT INTO ejemplo.fm_ventas_lineas(farmacia_codigo,sistema_origen,documento_id,linea_id,articulo_origen_id,cantidad,precio_unitario,importe_neto,descuento_linea,descuento_linea_tipo,descuento_operacion,devuelta,coste_historico)
    VALUES ('AA','erp','1','1','p',3,10,15,2,'importe',2,false,2),
           ('AA','erp','1','2','p',1,10,4,0,'importe',1,false,2),
           ('AA','erp','1','3','p',-1,10,-5,-1,'importe',0,false,2),
           ('AA','erp','1','4','p',1,10,5,1,'importe',0,true,2),
           ('BB','erp','1','1','p',1,7,3,null,null,null,false,1)`);
  assert.equal(await loadSalesBasis(db),false);
  const [legacy]=await run(buildDashboardMonthSQL("ejemplo","ventas"),[JSON.stringify([{id:1,code:"AA"}]),"2026-01-01","2026-02-01","2026-01-01"]);
  assert.equal(+legacy.importe,9);
  await migrate("082_inicio_pvp");
  const dashboard=createRetailDashboard(db,()=>"2026-02-10");
  const scope={slug:"test",schema:"ejemplo",farms:[{id:1,code:"AA"}],from:"2026-01-01",to:"2026-01-31"};
  const first=await dashboard(scope);
  assert.equal(first.sales.kpis.ventas,17);
  assert.equal(first.sales.kpis.margen,5);
  assert.equal(first.purchases.kpis.compras,50);
  assert.equal((await dashboard(scope)).cachedSalesDays,31);
  await run(`INSERT INTO ejemplo.fm_ventas_cabeceras(farmacia_codigo,sistema_origen,documento_id,fecha,lineas_completas,descuento_global,descuento_global_tipo)
    VALUES ('AA','erp','2','2026-02-02',true,1,'importe'),('BB','erp','2','2026-02-02',true,1,'importe'),
    ('AA','erp','3','2026-02-03',true,-1,'importe');
   INSERT INTO ejemplo.fm_ventas_lineas(farmacia_codigo,sistema_origen,documento_id,linea_id,articulo_origen_id,cantidad,precio_unitario,importe_neto,descuento_linea,descuento_linea_tipo,descuento_operacion,devuelta)
    VALUES ('AA','erp','2','1','p',1,11,2,1,'importe',null,false),
           ('AA','erp','2','2','q',1,20,5,0,'importe',null,false),
           ('BB','erp','2','1','p',1,10,3,0,'importe',0.3,false),
           ('BB','erp','2','2','q',1,10,3,0,'importe',null,false),
           ('AA','erp','3','1','p',-1,5,-2,0,'importe',null,true)`);
  const allocated=await run("SELECT articulo_id,venta,prorrateada FROM "+retailLines("ejemplo","$1","$2","$3")+" r ORDER BY articulo_id",[["AA"],"2026-02-02","2026-02-02"]);
  assert.deepEqual(allocated.map(r=>[r.articulo_id,+r.venta,r.prorrateada]),[["p",9.666667,true],["q",19.333333,true]]);
  const extended={...scope,farms:[...scope.farms,{id:2,code:"BB"}],from:"2026-02-01",to:"2026-02-10"};
  const both=await dashboard({...extended,bySite:true});
  assert.deepEqual(both.sales.sites.map(x=>[x.id,x.ventas,x.hasSales]),[[1,25,true],[2,19,true]]);
  assert.equal(both.sales.sites.reduce((n,r)=>n+r.compras,0),both.purchases.kpis.compras);
  assert.equal(both.sales.kpis.ventas,44);
  assert.equal((await dashboard(extended)).cachedSalesDays,18);
  assert.equal((await dashboard({...extended,refresh:true})).cachedSalesDays,0);
  let sellOut;
  setupSalesLaboratories({get(path,...handlers){if(path.endsWith("/sell-out"))sellOut=handlers.at(-1)}},db,{requireTenantModule:()=>[]});
  for(const parte of ["resumen","detalle"]){
   const request={context:{role:"superadministrador",client:{slug:"test",schema:"ejemplo"},allowedPharmacyIds:[1,2]},
    query:{desde:extended.from,hasta:extended.to,base:"2026-01-01",end:"2026-01-31",parte}};
   let data;
   await sellOut(request,{set(){return this},status(){return this},json(value){data=value}});
   const cells=data.filter(r=>r.p===0&&r.mon);
   assert.deepEqual(cells.map(r=>r.net).sort((a,b)=>a-b),[19,25]);
   assert.equal(cells.reduce((n,r)=>n+r.net,0),both.sales.kpis.ventas);
   if(parte==="detalle")assert.equal(data.filter(r=>r.p===0&&r.product).reduce((n,r)=>n+r.net,0),44);
  }
  await run("DELETE FROM ejemplo.fm_ventas_lineas WHERE documento_id IN ('2','3');DELETE FROM ejemplo.fm_ventas_cabeceras WHERE documento_id IN ('2','3')");
  const [pending]=await run("SELECT sum(importe) old,sum(pvp_con_descuento) discounted,sum(pvp_sin_descuento) gross FROM ejemplo.fm_ventas_analitica WHERE farmacia_codigo='AA'");
  assert.deepEqual([+pending.old,+pending.discounted,+pending.gross],[9,17,20]);
  await run("UPDATE ejemplo.fm_ventas_lineas SET descuento_operacion=3 WHERE farmacia_codigo='AA' AND linea_id IN ('1','2')");
  await assert.rejects(migrate("081_ventas_pvp"),/sin conciliar/);
  await run("UPDATE ejemplo.fm_ventas_lineas SET descuento_operacion=CASE WHEN linea_id='1' THEN 2 ELSE 1 END WHERE farmacia_codigo='AA' AND linea_id IN ('1','2')");
  await migrate("081_ventas_pvp");
  await migrate("081_ventas_pvp");
  await migrate("021_traspasos_salientes");
  assert.equal((await run("SELECT fuente FROM farmetrica.dashboard_consolidados_mensuales"))[0].fuente,"compras");
  assert.equal((await run("SELECT importe FROM fm_cierres_antes_pvp.dashboard_consolidados_mensuales"))[0].importe,"99");
  await assert.rejects(run("DELETE FROM farmetrica.dashboard_consolidados_mensuales"),/permanente/);
  const period=["2026-01-01","2026-01-31"];
  assert.equal(await loadSalesBasis(db),true);
  const [month]=await run(buildDashboardMonthSQL("ejemplo","ventas"),[JSON.stringify([{id:1,code:"AA"}]),period[0],"2026-02-01",period[0]]);
  assert.equal(+month.importe,17);
  assert.equal(+month.margen_coste,5);
  const [totals]=await run(buildSalesTotalsSql("ejemplo","month"),[...period,["AA"]]);
  assert.equal(totals.ventas,17);
  assert.equal(totals.total_margen,5);
  const [heat]=await run(buildSalesTicketHeatmapSQL("ejemplo"),[...period,["AA"]]);
  assert.equal(heat.sales,17);
  const [summary]=await run(buildSalesSummarySql("ejemplo","month"),[...period,[1],"test","",[]]);
  assert.equal(summary.monthly[0].ventas,17);
  const detail=buildSalesDetailSQL("ejemplo","margin");
  const [product]=await run(detail,[...period,["AA"],["1"],"",[],10,0,{}].slice(0,detail.includes("$9")?9:8));
  assert.equal(product.value,17);
  assert.equal(product.margin,5);
  let handler;
  setupSalesLaboratories({get(path,...handlers){if(path.endsWith("/sell-out"))handler=handlers.at(-1)}},db,{requireTenantModule:()=>[]});
  for(const cached of [false,true,"recent"]){
   if(cached){
    await startSellOutHistory(db,async()=>[{slug:"test",schema:"ejemplo",farms:[{id:1},{id:2}]}],{once:true});
    assert.equal((await run("SELECT count(*)::int n FROM ejemplo.fm_sellout_months_v4"))[0].n,48);
    assert.equal((await run("SELECT relpersistence FROM pg_class WHERE oid='ejemplo.fm_sellout_history_v4'::regclass"))[0].relpersistence,"p");
    // Fechas fijas: sembrar los meses de prueba si quedan fuera del reloj real.
    await run(`TRUNCATE ejemplo.fm_sellout_history_v4,ejemplo.fm_sellout_months_v4;
     INSERT INTO ejemplo.fm_sellout_history_v4
     SELECT 'test',farmacia_codigo,to_char(fecha,'YYYY-MM'),articulo_id,sum(unidades),
       sum(importe),sum(pvp_sin_descuento),sum(neto_farmatic),false,false,0,grouping(articulo_id)=1
     FROM ejemplo.fm_ventas_analitica GROUP BY GROUPING SETS ((2,3,4),(2,3));
     INSERT INTO ejemplo.fm_sellout_months_v4 VALUES
      ('test','2025-01',ARRAY['AA','BB'],now()),('test','2026-01',ARRAY['AA','BB'],now())`);
   }
   if(cached==="recent"){
    await run(`TRUNCATE ejemplo.fm_sellout_recent_rows_v1,ejemplo.fm_sellout_recent_v1;
     INSERT INTO ejemplo.fm_sellout_recent_rows_v1 SELECT h.*,'2026-01-01','2026-01-20'
      FROM ejemplo.fm_sellout_history_v4 h WHERE mon='2026-01';
     INSERT INTO ejemplo.fm_sellout_recent_v1 VALUES('test',ARRAY['AA','BB'],'2026-01-01','2026-01-20',now())`);
   }
   for(const parte of ["resumen","detalle","productos"]){
   const req={context:{role:"superadministrador",client:{slug:"test",schema:"ejemplo"},allowedPharmacyIds:[1,2]},
    query:{refrescar:cached?undefined:"1",desde:period[0],hasta:cached==="recent"?"2026-01-21":period[1],base:"2025-01-01",end:"2025-01-31",parte}};
   let rows;
   await handler(req,{set(){return this},status(){return this},json(value){rows=value}});
   assert.ok(Array.isArray(rows),JSON.stringify(rows));
   if(parte==="productos"){
    assert.ok(rows.every(r=>!r.mon&&r.p!==1));
    assert.equal(rows.find(r=>r.product).product,"123456");
    assert.equal(rows.find(r=>r.product).name,"Producto");
    let compact;
    await handler({...req,query:{...req.query,compacto:"1"}},{set(){return this},status(){return this},json(v){compact=v}});
    assert.deepEqual(compact.find(r=>r.product),{p:0,product:"123456",name:"Producto",gross:20,net:17,units:2,cost:0});
    assert.ok(rows.some(r=>r.brand==="Marca"&&r.lab==="Lab"));
    for(const key of ["brand","lab","product"]){
     const r=rows.find(r=>r.p===0&&r[key]);
     assert.deepEqual([r.gross,r.net,r.farmatic,r.units],[20,17,9,2]);
    }
    continue;
   }
   const current=rows.find(r=>r.p===0&&r.mon);
   assert.deepEqual([current.gross,current.net,current.farmatic,current.units],[20,17,9,2]);
   assert.equal(rows.find(r=>r.p===1&&r.mon).gross,7);
   if(parte==="detalle")for(const key of ["brand","lab","product"])assert.equal(rows.find(r=>r.p===0&&r[key]).net,17);
   }
  }
 }finally{await db.end()}
});

test("Sell Out separa meses, días cerrados y hoy sin duplicar los límites",()=>{
 const history={lo:"2025-01-01",hi:"2026-11-30"},recent={lo:"2026-12-01",hi:"2026-12-28"};
 assert.deepEqual(sellOutSegments("2026-01-01","2026-12-29",history,recent),[
  {from:"2026-01-01",to:"2026-11-30",cached:true},
  {from:"2026-12-01",to:"2026-12-28",recent:true},
  {from:"2026-12-29",to:"2026-12-29"}]);
 for(const [from,to] of [["2026-12-01","2026-12-15"],["2026-12-02","2026-12-29"]])
  assert.deepEqual(sellOutSegments(from,to,history,recent),[{from,to}]);
});
