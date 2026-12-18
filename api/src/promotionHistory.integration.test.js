import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import {setupPromotionObjectives} from "./promocionesObjetivos.js";
import {pharmacyDataCodeSQL} from "./pharmacyCodes.js";

test("PostgreSQL: histórico por CN coincide con consulta independiente y conserva el ámbito",{
 skip:!process.env.TEST_DB_URL
},async()=>{
 const pool=new pg.Pool({connectionString:process.env.TEST_DB_URL,max:2});
 const routes=new Map();
 setupPromotionObjectives({post(path,...handlers){routes.set(path,handlers.at(-1));}},pool,
  {requireTenantModule:()=>[]});
 const cns=["654321","654322"],ids=[1,5];
 const periods=[{id:"oct",from:"2026-10-01",to:"2026-10-31"},
  {id:"year",from:"2025-10-01",to:"2025-10-31"}];
 const context={client:{schema:"ampedia",slug:"ampedia"},allowedPharmacyIds:ids};
 async function request(section,pharmacyIds=ids){
  let status=200,data,err;
  const res={status(code){status=code;return res;},json(value){data=value;return res;}};
  await routes.get("/api/ventas/objetivos/historico")({context,
   body:{section,pharmacyIds,cns,periods}},res,error=>{err=error;});
  if(err)throw err;
  return {status,data};
 }
 try{
  const sales=await request("sales");
  assert.equal(sales.status,200);
  const {rows:metadata}=await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema='ampedia' AND table_name='articulos'");
  const normalized=metadata.some(c=>c.column_name==="cn_normalizado")?
   " OR left(btrim(a.cn_normalizado::text),6)=ANY($2::text[])":"";
  for(const period of periods){
   const {rows}=await pool.query(`
    SELECT f.id::text AS id, sum(v.unidades)::float8 AS units,sum(v.importe)::float8 AS amount
    FROM ampedia.fm_ventas_analitica v JOIN farmetrica.farmacias f
      ON f.cliente_slug='ampedia' AND upper(btrim(v.farmacia_codigo::text))=${pharmacyDataCodeSQL("f")}
    WHERE f.id=ANY($1::int[]) AND v.fecha >= $3::date AND v.fecha < ($4::date+interval '1 day')
      AND (btrim(v.articulo_id::text)=ANY($2::text[]) OR EXISTS (
        SELECT 1 FROM ampedia.articulos a
        WHERE upper(btrim(a.farmacia_codigo))=${pharmacyDataCodeSQL("f")}
         AND btrim(a.origen_id::text)=btrim(v.articulo_id::text)
         AND (a.origen_id::text=ANY($2::text[]) OR left(btrim(a.codigo_nacional::text),6)=ANY($2::text[])${normalized})
      ))
    GROUP BY f.id`,[ids,cns,period.from,period.to]);
   for(const id of ids){
    const expected=rows.find(r=>Number(r.id)===id);
    assert.equal(sales.data.periods[period.id][id]||0,expected?.units||0);
    assert.equal(sales.data.amounts[period.id][id]||0,expected?.amount||0);
   }
  }
  assert.ok(sales.data.periods.oct["5"]>0,"La correspondencia POL/VAL conserva ventas reales del fixture");
  const stock=await request("stock");
  assert.equal(stock.status,200);
  assert.equal(stock.data.stockUnavailable,false);
  assert.ok(Object.keys(stock.data.stock).every(id=>ids.includes(Number(id))));
  assert.equal((await request("sales",[2])).status,403);
 }finally{await pool.end();}
});
