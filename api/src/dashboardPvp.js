import {retailLines} from "./retailSales.js";
import {buildDashboardMonthSQL,madridDay,summarizeConsolidations} from "./dashboardConsolidations.js";

const next=iso=>new Date(Date.parse(iso)+86400000).toISOString().slice(0,10);
const monthEnd=iso=>new Date(Date.UTC(+iso.slice(0,4),+iso.slice(5,7),0)).toISOString().slice(0,10);
const valid=d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const product="nullif(btrim(articulo_id),'') IS NOT NULL";
const priced=product+" AND coste_historico>=0 AND neto_farmatic IS NOT NULL";
export function dailySalesSQL(schema){
 return `SELECT farmacia_codigo AS code,fecha::date::text AS dia,
  sum(venta) AS importe,sum(unidades) FILTER(WHERE ${product}) AS unidades,
  count(*) filas,count(venta) filas_importe,count(*) FILTER(WHERE ${product}) filas_producto,
  count(*) FILTER(WHERE ${priced}) filas_coste,
  sum(neto_farmatic) FILTER(WHERE ${priced}) ventas_con_coste,
  sum(neto_farmatic-unidades*coste_historico) FILTER(WHERE ${priced}) margen_coste
  FROM ${retailLines(schema,"$1","$2","$3")} v
  GROUP BY farmacia_codigo,fecha::date`;
}

// Agrupar únicamente huecos consecutivos con las mismas farmacias. No mezclar
// días ya calculados con una segunda lectura de los mismos movimientos.
function gaps(days,farms,covered){
 const ranges=[];
 for(const day of days){
  const missing=farms.filter(f=>!covered.has(f.code+"|"+day));
  if(!missing.length)continue;
  const key=JSON.stringify(missing),last=ranges.at(-1);
  if(last?.key===key&&next(last.to)===day&&last.from.slice(0,7)===day.slice(0,7)){
   last.to=day;
  }else ranges.push({key,farms:missing,from:day,to:day});
 }
 return ranges;
}
export function createRetailDashboard(pool,clock=madridDay){
 const pending=new Map();
 async function sales({slug,schema,farms,from,to,refresh},days,today){
  const covered=new Map(),codes=farms.map(f=>f.code);
  if(!refresh&&from<today){
   const {rows}=await pool.query(`SELECT codigo,dia::text,datos FROM farmetrica.inicio_pvp_diario
    WHERE cliente=$1 AND esquema=$2 AND codigo=ANY($3::text[]) AND dia BETWEEN $4 AND $5
    AND dia<$6 AND actualizado>now()-interval '24 hours'`,[slug,schema,codes,from,to,today]);
   for(const r of rows)covered.set(r.codigo+"|"+r.dia,r.datos);
  }
  const cached=covered.size;
  for(const range of gaps(days,farms,covered)){
   const sites=range.farms.map(f=>f.code),key=JSON.stringify([slug,schema,sites,range.from,range.to]);
   if(!pending.has(key)){
    const job=(async()=>{
     const {rows}=await pool.query(dailySalesSQL(schema),[sites,range.from,range.to]);
     const actual=new Map(rows.map(r=>[r.code+"|"+r.dia,r]));
     const result=[];
     for(let dia=range.from;dia<=range.to;dia=next(dia))for(const code of sites){
      result.push({code,dia,...actual.get(code+"|"+dia)});
     }
     const closed=result.filter(r=>r.dia<today&&r.filas===r.filas_importe);
     if(closed.length)await pool.query(`INSERT INTO farmetrica.inicio_pvp_diario(cliente,esquema,codigo,dia,datos)
       SELECT $1,$2,x->>'code',(x->>'dia')::date,x FROM jsonb_array_elements($3::jsonb) x
       ORDER BY 3,4 ON CONFLICT(cliente,esquema,codigo,dia)
       DO UPDATE SET datos=excluded.datos,actualizado=excluded.actualizado`,
       [slug,schema,JSON.stringify(closed)]);
     return result;
    })().finally(()=>pending.delete(key));
    pending.set(key,job);
   }
   for(const r of await pending.get(key))covered.set(r.code+"|"+r.dia,r);
  }
  return {cached,rows:[...covered.values()].map(r=>({...r,fuente:"ventas",mes:r.dia}))};
 }
 async function purchases({slug,schema,farms,from,to},days,today){
  const ids=farms.map(f=>f.id),codes=new Map(farms.map(f=>[Number(f.id),f.code]));
  const covered=new Set(),result=[];
  if(from<today){
   const {rows}=await pool.query(`SELECT farmacia_id,mes::text AS dia,true AS mensual,importe,unidades,filas,filas_importe,filas_unidades,filas_producto,documentos
    FROM farmetrica.dashboard_consolidados_mensuales
    WHERE cliente_slug=$1 AND farmacia_id=ANY($2::int[]) AND fuente='compras'
     AND mes >= $3 AND mes+interval '1 month'<=least($4::date+1,$5::date)
    UNION ALL
    SELECT farmacia_id,dia::text,false,importe,unidades,filas,filas_importe,filas_unidades,filas_producto,documentos
    FROM farmetrica.dashboard_consolidados_diarios
    WHERE cliente_slug=$1 AND farmacia_id=ANY($2::int[]) AND fuente='compras'
     AND dia BETWEEN $3 AND $4 AND dia<$5 ORDER BY mensual DESC`,[slug,ids,from,to,today]);
   for(const r of rows){
    const code=codes.get(Number(r.farmacia_id));
    if(covered.has(code+"|"+r.dia))continue;
    result.push({...r,mes:r.dia,fuente:"compras"});
    const end=r.mensual?monthEnd(r.dia):r.dia;
    for(let d=r.dia;d<=end;d=next(d))covered.add(code+"|"+d);
   }
  }
  for(const r of gaps(days,farms,covered)){
   const {rows}=await pool.query(buildDashboardMonthSQL(schema,"compras"),
    [JSON.stringify(r.farms),r.from,next(r.to),r.from.slice(0,7)+"-01"]);
   result.push(...rows);
  }
  return result;
 }
 return async function read(scope,salesOnly=false){
  const {slug,schema,from,to}=scope;
  if(!slug||!/^[a-z][a-z0-9_]{1,62}$/.test(schema)||!valid(from)||!valid(to)||from>to||
   Date.parse(to)-Date.parse(from)>3660*86400000)return {available:false,reason:"range"};
  const farms=[...new Map(scope.farms.map(f=>[f.code,f])).values()];
  const days=[],today=clock();
  for(let d=from;d<=to;d=next(d))days.push(d);
  const params={...scope,farms};
  const [sale,buy]=await Promise.all([sales(params,days,today),salesOnly?[]:purchases(params,days,today)]);
  const result=summarizeConsolidations([...sale.rows,...buy],from,to);
  if(scope.bySite){
   const byCode=new Map(farms.map(f=>[f.code,[]]));
   const byId=new Map(farms.map(f=>[Number(f.id),byCode.get(f.code)]));
   for(const row of sale.rows)byCode.get(row.code)?.push(row);
   for(const row of buy)byId.get(Number(row.farmacia_id))?.push(row);
   result.sales.sites=farms.map(f=>{
    const rows=byCode.get(f.code);
    const {sales,purchases}=summarizeConsolidations(rows,from,to);
    return {id:f.id,ventas:sales.kpis.ventas,unidades:sales.kpis.unidades,
     hasSales:rows.some(r=>r.fuente==="ventas"&&Number(r.filas)>0),
     ...(salesOnly?{}:{compras:purchases.kpis.compras})};
   });
  }
  result.sales.basis="pvp_con_descuento";
  return {...result,cachedSalesDays:sale.cached};
 };
}

// Precargar en segundo plano el período inicial. Solo se leen los días
// cerrados que faltan o caducaron, del mes más reciente al más antiguo.
export function warmRetailDashboard(service){
 let running=false;
 async function warm(){
  if(running)return;
  running=true;
  try{
   const today=madridDay();
   for(const scope of await service.sourceScopes()){
    const farms=scope.farms.filter(f=>f.code);
    if(!farms.length)continue;
    for(const i of [0,1,2,3,4,5,12,13,14,15,16,17]){
     const start=new Date(today.slice(0,7)+"-01T00:00:00Z");
     start.setUTCMonth(start.getUTCMonth()-i);
     const from=start.toISOString().slice(0,10);
     const to=i?monthEnd(from):new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
     if(from<=to)await service.readRetail({...scope,farms,from,to},true);
    }
   }
  }catch(e){console.warn("INICIO_PVP_CACHE",e.code||e.name)}
  finally{running=false}
 }
 setTimeout(warm,7000).unref();
 setInterval(warm,3600000).unref();
}
