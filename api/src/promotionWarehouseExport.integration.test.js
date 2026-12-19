import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {warehouseTicketDiscountSQL,completeWarehouseTicketNames} from "./promotionWarehouseExport.js";
import {nameTicketArticleRows} from "./articleNames.js";
import {promotionTicketQuery} from "./promotionTicketDetail.js";
import {resolvePromotionArticleKeys} from "./promocionesArticulos.js";

test("PostgreSQL: importe de descuento explícito, recuperado y desconocido sin inventar importes",{
 skip:!process.env.TEST_DB_URL
},async()=>{
 const db=new pg.Client({connectionString:process.env.TEST_DB_URL});await db.connect();
 try{
  const {rows}=await db.query("SELECT v.id,("+warehouseTicketDiscountSQL()+")::float8 AS discount FROM (VALUES (1,'almacen',NULL::numeric,0::numeric,10::numeric,2::numeric,15::numeric),(2,'almacen',0,0,10,2,15),(3,'almacen',NULL,2,10,2,15),(4,'almacen',NULL,0,10,2,20),(5,'almacen',NULL,0,NULL,2,15),(6,'farmacia',NULL,0,10,2,15),(7,'almacen',NULL,0,10,-2,-15),(8,'almacen',NULL,0,10,2,21)) AS v(id,tipo,descuento_linea,descuento_operacion_documento,precio_unitario,unidades,importe) CROSS JOIN LATERAL (SELECT v.tipo AS tipo_establecimiento) f ORDER BY v.id");
  assert.deepEqual(rows.map(r=>r.discount),[5,0,null,0,null,null,5,null]);
 }finally{await db.end()}
});
test("PostgreSQL: resolver artículos ERP y nombre de un almacén autorizado",{
 skip:!process.env.TEST_DB_URL
},async()=>{
 const db=new pg.Client({connectionString:process.env.TEST_DB_URL});await db.connect();
 try{
  await db.query("BEGIN");
  await db.query("CREATE SCHEMA prom_alm_ci");
  await db.query("INSERT INTO farmetrica.clientes(slug,nombre,esquema_datos) VALUES('prom_alm_ci','CI almacén','prom_alm_ci')");
  const {rows:est}=await db.query("INSERT INTO farmetrica.farmacias(cliente_slug,nombre,codigo_origen,tipo_establecimiento) VALUES('prom_alm_ci','CI almacén','ALM','almacen'),('prom_alm_ci','CI farmacia','F1','farmacia') RETURNING id,codigo_origen");
  const warehouse=est.find(x=>x.codigo_origen==="ALM").id,pharmacy=est.find(x=>x.codigo_origen==="F1").id;
  await db.query("CREATE TABLE prom_alm_ci.articulos(farmacia_codigo text,origen_id text,nombre text,codigo_nacional text)");
  await db.query("INSERT INTO prom_alm_ci.articulos VALUES('ALM','ERP-1','Artículo almacén','123456'),('F1','ERP-1','Otro artículo','234567'),('F1','ERP-2','Nombre por CN','345678')");
  const context={client:{slug:"prom_alm_ci",schema:"prom_alm_ci"},allowedPharmacyIds:[warehouse,pharmacy]};
  const cn=["123456","345678"];
  const links=await resolvePromotionArticleKeys(db,context,cn);
  assert.ok(links.some(a=>a.key===warehouse+"|ERP-1"&&a.cn==="123456"));
  const rows=await nameTicketArticleRows(db,context,[{pharmacyId:String(warehouse),cn:"ERP-1"},{pharmacyId:String(warehouse),cn:"345678"},{pharmacyId:String(pharmacy),cn:"ERP-1"}]);
  assert.equal(rows[0].articleName,"Artículo almacén");
  assert.equal(rows[2].articleName,"Otro artículo");
  const completed=await completeWarehouseTicketNames(db,context,rows,{warehouseIds:[warehouse],cns:cn,articleKeys:links});
  assert.equal(completed[1].nationalCode,"345678");
  assert.ok(completed[1].articleName);
  await db.query("SELECT farmetrica.preparar_modelo_documental('prom_alm_ci')");
  await db.query(`INSERT INTO prom_alm_ci.fm_ventas_cabeceras(farmacia_codigo,sistema_origen,documento_id,fecha,numero_documento,estado,lineas_completas) VALUES
   ('ALM','ERP','A','2026-11-10','A','emitido',true),
   ('F1','ERP','B','2026-11-11','B','emitido',true),
   ('F1','ERP','C','2026-11-12','C','cancelado',true),
   ('ALM','ERP','D','2026-11-12','D','emitido',false),
   ('ALM','ERP','E','2026-10-12','E','emitido',true)`);
  await db.query(`INSERT INTO prom_alm_ci.fm_ventas_lineas(farmacia_codigo,sistema_origen,documento_id,linea_id,articulo_origen_id,cantidad,precio_unitario,importe_neto,devuelta,anulada) VALUES
   ('ALM','ERP','A','1','ERP-1',2,10,15,false,false),
   ('F1','ERP','B','1','ERP-1',2,10,15,false,false),
   ('F1','ERP','B','2','ERP-2',1,8,8,true,false),
   ('F1','ERP','B','3','ERP-2',1,8,8,false,true),
   ('F1','ERP','C','1','ERP-2',1,8,8,false,false),
   ('ALM','ERP','D','1','ERP-1',1,10,10,false,false),
   ('ALM','ERP','E','1','ERP-1',1,10,10,false,false)`);
  const options={start:"2026-11-01",end:"2026-11-30",cns:cn,orderBy:"net",orderDir:"desc"};
  const fetchPage=async (patch={},scope=context)=>(await db.query(promotionTicketQuery(scope,{...options,...patch},links))).rows;
  const data=await fetchPage();
  assert.deepEqual(await fetchPage({plan:"headers"}),data,"Los dos planes devuelven exactamente las mismas líneas");
  assert.equal(data.length,2,"Solo CN de promoción, en la farmacia correcta, con ventas válidas");
  assert.deepEqual(data.map(r=>r._total),[2,2]);
  assert.deepEqual(data.map(r=>r.net),[15,-8]);
  assert.equal(data[0].pharmacyId,String(warehouse));
  assert.equal(data[0].lineDiscount,5);
  assert.equal(data[0].gross,20);
  assert.equal(data[1].quantity,-1);
  assert.equal((await fetchPage({limit:1,offset:1}))[0].net,-8);
  const beyond=await fetchPage({offset:2});assert.equal(beyond[0]._total,2);assert.equal(beyond[0].pharmacyId,null);
  assert.equal((await fetchPage({columnFilters:{cn:["123456"]}}))[0]._total,1);
  assert.equal((await fetchPage({farmaciaId:String(warehouse),ticket:"A"}))[0]._total,1);
  assert.equal((await fetchPage({},{...context,allowedPharmacyIds:[pharmacy]}))[0]._total,1);
  const restricted=await nameTicketArticleRows(db,{...context,allowedPharmacyIds:[pharmacy]},[{pharmacyId:String(warehouse),cn:"ERP-1"}]);
  assert.equal(restricted[0].articleName,null);
 }finally{await db.query("ROLLBACK").catch(()=>{});await db.end()}
});
