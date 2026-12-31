import test from "node:test";
import assert from "node:assert/strict";
import {setupSalesOverview,employeePerformanceSQL,employeePerformanceDetailSQL,employeeMonthlySQL,employeeCategorySQL,employeeCategoryCatalogSQL} from "./salesOverview.js";
import {retailLines} from "./retailSales.js";

test("La consulta conserva la identidad del documento y el PVP de Sell out",()=>{
 const sql=employeePerformanceSQL("demo");
 assert.match(sql,/GROUP BY farmacia_codigo,sistema_origen,documento_id/);
 assert.match(sql,/GROUP BY t.farmacia_codigo,h.empleado_id/);
 assert.match(sql,/pvp_con_descuento AS venta/);
 assert.match(sql,/count\(venta\)=count\(\*\)/);
 assert.throws(()=>employeePerformanceSQL('no"valido'));
 assert.doesNotMatch(retailLines("demo","$3","$1","$2"),/coste_historico,sistema_origen/);
});

test("Rendimiento exige ventas y limita la consulta a farmacias autorizadas",async()=>{
 let route,query,released=false;
 const app={get(path,fn){if(path.endsWith("/rendimiento-empleados"))route=fn}};
 const pool={async connect(){return {
  async query(q){if(typeof q==="string")return;
   query=q;return {rows:[{code:"ABA",sellerId:null,tickets:2,units:4,sales:80}]};
  },release(){released=true}
 }}};
 setupSalesOverview(app,pool,{requireTenant:()=>[]});
 const context={role:"gestor",client:{schema:"demo",slug:"test"},sections:{},modules:{ventas:true},
  allowedPharmacyIds:[1],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"}]};
 const req={context,query:{desde:"2026-01-01",hasta:"2026-01-31",farmacias:"2"}};
 const res={status(code){this.code=code;return this},json(data){this.data=data},setHeader(){}};
 const run=()=>route(req,res,e=>{throw e});
 await run();assert.equal(res.code,403);
 context.sections.ventas=true;
 await run();assert.equal(res.code,403);assert.equal(query,undefined);
 req.query.farmacias="1";
 await run();assert.deepEqual(query.values,["2026-01-01","2026-01-31",["ABA"]]);
 assert.equal(res.data.rows[0].pharmacy,"Centro");
 assert.equal(released,true);
});

test("Detalle conserva documentos, separa total y familia y delimita el maestro al cliente",()=>{
 const sql=employeePerformanceDetailSQL("demo");
 assert.match(sql,/GROUPING SETS \(\(\),\(g\.nombre\)\)/);
 assert.match(sql,/a\.cliente_slug=\$4/);
 assert.match(sql,/pvp_con_descuento AS venta/);
 assert.match(sql,/v\.sistema_origen,v\.documento_id/);
 assert.match(sql,/count\(v\.venta\)=count\(\*\)/);
 assert.throws(()=>employeePerformanceDetailSQL('no"valido'));
});

test("El detalle tiene el mismo control de acceso y pasa el cliente a la consulta",async()=>{
 let route,query,released=false;
 const app={get(path,fn){if(path.endsWith("/rendimiento-empleados-detalle"))route=fn}};
 const pool={async connect(){return {
  async query(q){if(typeof q==="string")return;query=q;
   return {rows:[{code:"ABA",sellerId:"12",month:"2026-01",kind:"total",sales:80,units:4,tickets:2}]};
  },release(){released=true}
 }}};
 setupSalesOverview(app,pool,{requireTenant:()=>[]});
 const req={context:{role:"gestor",client:{schema:"demo",slug:"test"},sections:{ventas:true},modules:{ventas:true},
  allowedPharmacyIds:[1],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"}]},
  query:{desde:"2026-01-01",hasta:"2026-01-31",farmacias:"2"}};
 const res={status(code){this.code=code;return this},json(data){this.data=data},setHeader(){}};
 const run=()=>route(req,res,e=>{throw e});
 await run();assert.equal(res.code,403);assert.equal(query,undefined);
 req.query.farmacias="1";await run();
 assert.deepEqual(query.values,["2026-01-01","2026-01-31",["ABA"],"test"]);
 assert.equal(res.data.rows[0].pharmacy,"Centro");
 assert.equal(released,true);
});

test("El resumen mensual evita el maestro de familias y ambas consultas reutilizan el vendedor de la vista",()=>{
 const summary=employeeMonthlySQL("demo"),detail=employeePerformanceDetailSQL("demo");
 assert.doesNotMatch(summary,/familias_globales/);
 for(const sql of [summary,detail]){
  assert.match(sql,/vendedor_id/);
  assert.match(sql,/YYYY-MM-DD/);
  // retailLines mantiene la cabecera únicamente para prorratear descuentos globales.
  assert.equal((sql.match(/fm_ventas_cabeceras/g)||[]).length,1);
  assert.match(sql,/pvp_con_descuento AS venta/);
 }
});

test("El ranking usa las categorías ERP del esquema autorizado, no el maestro de familias",()=>{
 const sql=employeeCategorySQL("demo");
 assert.match(sql,/"demo"\.categorias/);
 assert.match(sql,/"demo"\.articulos_categorias/);
 assert.match(sql,/n\.nivel IN \(1,2\)/);
 assert.match(sql,/btrim\(entorno\)='1'/);
 assert.match(sql,/lower\(btrim\(activa\)\) IN/);
 assert.match(sql,/p\.farmacia_codigo=t\.farmacia_codigo AND p\.categoria_padre_id=t\.descendant_id/);
 assert.match(sql,/SELECT t\.farmacia_codigo,p\.origen_id,t\.category_id,t\.name/);
 assert.match(sql,/upper\(btrim\(a\.articulo_id\)\) AS ref/);
 assert.match(sql,/sold_assignments AS MATERIALIZED/);
 assert.match(sql,/coalesce\(t\.category_id,fallback\.category_id\)/);
 assert.match(sql,/leaf_level DESC NULLS LAST/);
 assert.match(sql,/btrim\(a\.nivel_2\)/);
 assert.match(sql,/JOIN mapped m USING \(farmacia_codigo,articulo_id\)/);
 assert.match(sql,/'total' AS kind/);
 assert.match(sql,/'category' AS kind/);
 assert.doesNotMatch(sql,/familias_globales/);
 assert.throws(()=>employeeCategorySQL('no"valido'));
});
test("La ruta de categorías usa el mismo control de acceso y el histórico independiente",async()=>{
 let route,scope;
 const app={get(path,fn){if(path.endsWith("/rendimiento-empleados-categorias"))route=fn}};
 const pool={async query(q){
  if(q.text.includes("information_schema.columns"))return {rows:[]};
  assert.deepEqual(q.values,[["ABA"]]);assert.match(q.text,/FROM category_labels/);
  return {rows:[{code:"ABA",categoryId:"7",name:"DENTAL"},{code:"ABA",categoryId:"9",name:"SIN VENTAS"}]};
 }};
 setupSalesOverview(app,pool, {requireTenant:()=>[],categoryHistory:{async read(s,detail){
  scope=s;assert.equal(detail,true);return [{code:"ABA",kind:"category",family:"DENTAL",sellerId:"1",sales:30}];
 }}});
 const req={context:{role:"gestor",client:{schema:"demo",slug:"test"},sections:{ventas:true},modules:{ventas:true},
  allowedPharmacyIds:[1],pharmacies:[{id:1,databaseCode:"ABA",name:"Centro"}]},
  query:{desde:"2026-01-01",hasta:"2026-01-31",farmacias:"2"}};
 const res={status(code){this.code=code;return this},json(data){this.data=data},setHeader(){}};
 const run=()=>route(req,res,e=>{throw e});
 await run();assert.equal(res.code,403);assert.equal(scope,undefined);
 req.query.farmacias="1";await run();assert.deepEqual(scope.codes,["ABA"]);
 assert.equal(res.data.rows[0].family,"DENTAL");
 assert.equal(res.data.rows[0].pharmacyId,1);
 assert.deepEqual(res.data.categories,[{categoryId:"7",name:"DENTAL",pharmacyId:1},{categoryId:"9",name:"SIN VENTAS",pharmacyId:1}]);
});

test("El catálogo de categorías depende sólo del maestro autorizado, no de las ventas ni del histórico",()=>{
 const sql=employeeCategoryCatalogSQL("demo");
 assert.match(sql,/"demo"\.categorias/);
 assert.match(sql,/upper\(btrim\(farmacia_codigo\)\)=ANY\(\$1::text\[\]\)/);
 assert.match(sql,/FROM category_nodes n JOIN report_groups/);
 assert.match(sql,/SELECT DISTINCT farmacia_codigo,category_id AS origen_id,name FROM principal/);
 assert.doesNotMatch(sql,/articulos_categorias|fm_ventas|\$2/);
 assert.throws(()=>employeeCategoryCatalogSQL('no"valido'));
});

test("Las siete columnas del Excel usan grupos comerciales y el respaldo de familia no duplica ventas",()=>{
 const sql=employeeCategorySQL("demo",{articles:true,families:true});
 const catalog=employeeCategoryCatalogSQL("demo",{families:true});
 for(const name of ["DERMOCOSMÉTICA","CAPILAR","CORPORAL","INFANTIL","ORTOPEDIA BOTIQUIN","DENTAL","COMPLEMENTOS ORALES"]){
  assert.ok(sql.includes(name));assert.ok(catalog.includes(name));
 }
 assert.match(sql,/'BUCAL','excel:dental','DENTAL'/);
 assert.match(sql,/'BOTIQUIN','excel:ortopedia-botiquin'/);
 assert.match(sql,/'VITAMINAS Y COMPLEMENTOS','excel:complementos-orales'/);
 assert.match(sql,/"demo"\.familias/);
 assert.match(sql,/HAVING count\(DISTINCT f\.category_id\)=1/);
 assert.match(sql,/FROM family_mapped f WHERE NOT EXISTS\(SELECT 1 FROM category_mapped/);
 assert.doesNotMatch(sql,/btrim\(entorno\)='2'/);
});


test("Los segmentos usan el maestro del cliente y agrupan una vez cada documento y segmento",()=>{
 const sql=employeeCategorySQL("demo",{articles:true,families:true,segments:true});
 assert.ok(sql.includes("a.cliente_slug=$4 AND a.farmacia_codigo=v.farmacia_codigo AND a.articulo_origen_id=v.raw_articulo_id"));
 assert.ok(sql.includes("coalesce(g.segmento,'SIN_DETERMINAR')"));
 assert.ok(sql.includes("GROUPING SETS ((),(v.category_id,v.category),(v.segment),(v.category_id,v.category,v.segment))"));
 assert.ok(sql.includes("'category_segment'"));
 assert.ok(sql.includes("HAVING grouping(v.category_id)=1 OR v.category_id IS NOT NULL"));
});


test("La clasificación y normalización se resuelven una vez por referencia vendida",()=>{
 const sql=employeeCategorySQL("demo",{articles:true,families:true,segments:true});
 assert.match(sql,/source_refs AS MATERIALIZED/);
 assert.match(sql,/SELECT DISTINCT farmacia_codigo,raw_articulo_id/);
 assert.match(sql,/JOIN sold_numeric_refs r/);
 assert.match(sql,/FROM source_refs v/);
 assert.match(sql,/FROM raw_sales v LEFT JOIN keyed_refs r/);
 assert.match(sql,/SELECT DISTINCT farmacia_codigo,articulo_id,.* AS lookup FROM keyed_refs/);
 assert.match(sql,/numeric_master AS MATERIALIZED/);
 assert.match(sql,/raw_assignments AS MATERIALIZED/);
 assert.match(sql,/r.raw_lookup=length\(v.farmacia_codigo\)/);
 assert.match(sql,/JOIN sold_refs r ON r.lookup=/);
 assert.match(sql,/classified_refs AS MATERIALIZED/);
 assert.match(sql,/classified_sales AS MATERIALIZED/);
 assert.match(sql,/FROM classified_sales v/);
});

