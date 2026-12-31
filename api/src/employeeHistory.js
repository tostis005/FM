import {sellOutMonthEnd} from "./sellOutHistory.js";
// La cobertura se guarda por farmacia y mes, incluso cuando no hay tickets.
// Los cierres completos se reutilizan; ningún tramo parcial se extrapola.
const IDENT=/^[a-z][a-z0-9_]{1,62}$/;
const day=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const after=d=>new Date(Date.parse(d+"T00:00:00Z")+86400000).toISOString().slice(0,10);
const monthOffset=(date,n)=>new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1+n,1)).toISOString().slice(0,7);

export function employeeMonthSegments(from,to,today){
 const segments=[];
 for(let start=from;start<=to;){
  const mon=start.slice(0,7),end=sellOutMonthEnd(mon),last=end<to?end:to;
  // Los datos diarios permiten seleccionar cualquier subrango cubierto.
  // Sólo se publica el mes completo o el mes abierto hasta hoy.
  const expected=mon===today.slice(0,7)?today:end;
  segments.push({mon,from:start,to:last,cacheable:last<=today&&mon>=monthOffset(today,-48),publishable:start===mon+"-01"&&last===expected&&last<=today&&mon>=monthOffset(today,-48)});
  start=after(last);
 }
 return segments;
}
export function employeeMissingPlan(segments,codes,cached,maxMonthsPerQuery=Infinity){
 const covered=new Map(cached.map(row=>[JSON.stringify([row.site,row.mon]),row]));
 const output=[],missing=[];
 for(const segment of segments){
  const absent=[];
  for(const site of codes){
   const item=covered.get(JSON.stringify([site,segment.mon]));
   if(segment.cacheable&&item?.last_day>=segment.to&&Array.isArray(item.payload)){
    if(item.whole&&segment.from===segment.mon+"-01"&&segment.to===item.last_day){
     for(const r of item.payload)output.push(r);
    }
    else for(const row of item.payload)if(row.day>=segment.from&&row.day<=segment.to)output.push(row);
   }
   else absent.push(site);
  }
  if(absent.length){
   const prev=missing.at(-1);
   if(prev&&prev.segments.length<maxMonthsPerQuery&&after(prev.to)===segment.from&&JSON.stringify(prev.codes)===JSON.stringify(absent)){
    prev.to=segment.to;prev.segments.push(segment);
   }else missing.push({from:segment.from,to:segment.to,codes:absent,segments:[segment]});
  }
 }
 return {output,missing};
}
export function employeeSnapshots(segments,codes,rows){
 const grouped=new Map();
 for(const r of rows){
  const key=JSON.stringify([r.code,r.month]);
  if(!grouped.has(key))grouped.set(key,[]);
  grouped.get(key).push(r);
 }
 return segments.filter(s=>s.publishable).flatMap(s=>codes.map(site=>{
  const payload=grouped.get(JSON.stringify([site,s.mon]))||[],monthly=employeeMonthlyRows(payload);
  return {site,mon:s.mon,last_day:s.to,payload,totals:payload.filter(r=>r.kind==="total"),
   monthly,monthly_totals:monthly.filter(r=>r.kind==="total")};
 }));
}
export function employeeMonthlyRows(rows){
 const grouped=new Map();
 for(const {day,...row} of rows){
  const key=JSON.stringify([row.code,row.sellerId,row.month,row.kind,row.categoryId??null,row.family]);
  const old=grouped.get(key);
  if(!old){grouped.set(key,{...row});continue}
  old.tickets+=row.tickets;
  for(const field of ["sales","units"])old[field]=old[field]==null||row[field]==null?null:old[field]+row[field];
 }
 return [...grouped.values()];
}
export function createEmployeeHistory(pool,{detailSQL,summarySQL,sourceScopes,now=day,logger=console,tableName="fm_employee_months_v1",refreshUnlinkedCategories=false,maxMonthsPerQuery=Infinity,summaryFallback,currentRefreshMinutes=4,currentTtlMinutes=10}){
 if(!IDENT.test(tableName))throw Error("Tabla de histórico inválida");
 const table=schema=>{if(!IDENT.test(schema))throw Error("Esquema inválido");return `"${schema}"."${tableName}"`};
 const initialized=new Map(),inflight=new Map(),attempted=new Map(),recent=new Map(),batchSizes=new Map();
 let busy=false;
 async function ensure(schema){
  if(!initialized.has(schema)){
   const name=table(schema);
   const promise=pool.query({text:`CREATE TABLE IF NOT EXISTS ${name}(
    tenant text NOT NULL,site text NOT NULL,mon text NOT NULL,last_day date NOT NULL,
    built timestamptz NOT NULL,payload jsonb NOT NULL,totals jsonb NOT NULL,monthly jsonb NOT NULL,monthly_totals jsonb NOT NULL,PRIMARY KEY(tenant,site,mon))`,query_timeout:8000})
    .then(()=>true).catch(e=>{initialized.delete(schema);logger.warn("EMPLOYEE_HISTORY_TABLE",e.code||e.name);return false});
   initialized.set(schema,promise);
  }
  return initialized.get(schema);
 }
 async function raw(s,detail){
  const key=JSON.stringify([s.schema,s.tenant,s.from,s.to,s.codes,detail]);
  if(inflight.has(key))return inflight.get(key);
  const hit=recent.get(key);
  if(hit&&Date.now()-hit.at<90000)return hit.rows;
  if(hit)recent.delete(key);
  const pending=(async()=>{
   let conn;
   try{
    conn=await pool.connect();
    await conn.query("BEGIN READ ONLY");
    await conn.query("SET LOCAL statement_timeout='100s'");
    const {rows}=await conn.query({text:detail?await detailSQL(s.schema,conn):summarySQL(s.schema),
     values:detail?[s.from,s.to,s.codes,s.tenant]:[s.from,s.to,s.codes],query_timeout:108000});
    await conn.query("ROLLBACK");
    return rows;
   }catch(e){if(conn)await conn.query("ROLLBACK").catch(()=>{});throw e}
   finally{conn?.release()}
  })();
  inflight.set(key,pending);
  try{
   const rows=await pending;
   // Rangos cortos aún sin un cierre completo: reutilizar una lectura reciente
   // al cambiar fechas y volver atrás. Límite de memoria y caducidad breve.
   if(rows.length<=20000&&!employeeMonthSegments(s.from,s.to,now()).every(x=>x.publishable)){
    recent.set(key,{at:Date.now(),rows});
    while(recent.size>12)recent.delete(recent.keys().next().value);
   }
   return rows;
  }finally{inflight.delete(key)}
 }
 async function publish(s,segments,rows,built){
  const entries=employeeSnapshots(segments,s.codes,rows);
  if(!entries.length)return;
  await pool.query({text:`INSERT INTO ${table(s.schema)} AS existing(tenant,site,mon,last_day,built,payload,totals,monthly,monthly_totals)
   SELECT $1,x.site,x.mon,x.last_day,$2::timestamptz,x.payload,x.totals,x.monthly,x.monthly_totals
   FROM jsonb_to_recordset($3::jsonb) AS x(site text,mon text,last_day date,payload jsonb,totals jsonb,monthly jsonb,monthly_totals jsonb)
   ON CONFLICT(tenant,site,mon) DO UPDATE SET last_day=excluded.last_day,built=excluded.built,payload=excluded.payload,totals=excluded.totals,monthly=excluded.monthly,monthly_totals=excluded.monthly_totals
   WHERE existing.built<=excluded.built`,values:[s.tenant,built,JSON.stringify(entries)],query_timeout:15000});
 }
 async function read(s,detail=true,{cachedOnly=false,onMissing}={}){
  s={...s,codes:[...new Set(s.codes)].sort()};
  if(!s.codes.length)return [];
  const today=now(),segments=employeeMonthSegments(s.from,s.to,today);
  const loadPart=(scope)=>!detail&&summaryFallback?summaryFallback(scope):raw(scope,detail);
  const uncached=async()=>{
   if(cachedOnly)return null;
   if(!detail&&summaryFallback)return summaryFallback(s);
   const rows=[];
   for(const part of employeeMissingPlan(segments,s.codes,[],maxMonthsPerQuery).missing)for(const r of await loadPart({...s,...part}))rows.push(r);
   return employeeMonthlyRows(rows);
  };
  if(!segments.some(x=>x.cacheable))return uncached();
  if(!await ensure(s.schema))return uncached();
  let cached=[];
  try{
   ({rows:cached}=await pool.query({text:`SELECT site,mon,last_day::text,
     (mon||'-01'>=$6 AND last_day<=$7::date) AS whole,
     CASE WHEN mon||'-01'>=$6 AND last_day<=$7::date THEN ${detail?"monthly":"monthly_totals"}
      ELSE (SELECT coalesce(jsonb_agg(e.item),'[]'::jsonb) FROM jsonb_array_elements(${detail?"payload":"totals"}) AS e(item)
       WHERE e.item->>'day'>=$6::text AND e.item->>'day'<=($7::date)::text) END AS payload
    FROM ${table(s.schema)} WHERE tenant=$1 AND site=ANY($2::text[])
    AND mon BETWEEN $3 AND $4 AND built>now()-CASE WHEN mon=$5 THEN interval '${Number(currentTtlMinutes)} minutes' ELSE interval '72 hours' END`,
    values:[s.tenant,s.codes,s.from.slice(0,7),s.to.slice(0,7),today.slice(0,7),s.from,s.to],query_timeout:8000}));
  }catch(e){logger.warn("EMPLOYEE_HISTORY_READ",e.code||e.name);return uncached()}
  const {output,missing}=employeeMissingPlan(segments,s.codes,cached,maxMonthsPerQuery);
  if(cachedOnly&&missing.length){
   if(!onMissing||!cached.length)return null;
   onMissing(missing);
   return employeeMonthlyRows(output);
  }
  // Las filas enteras ya están agregadas por farmacia, mes y vendedor.
  if(!missing.length&&cached.every(item=>item.whole))return output;
  const result=detail?output:output.filter(r=>r.kind==="total");
  for(const part of missing){
   // Para comparativas parciales frecuentes (p. ej. del 1 al 20 del
   // año anterior), guardar el cierre completo y devolver sólo los días pedidos.
   const expand=detail&&refreshUnlinkedCategories&&part.segments.every(x=>x.cacheable)&&
    part.segments.some(x=>!x.publishable&&Number(x.to.slice(-2))-Number(x.from.slice(-2))>=6);
   const first=part.segments[0].mon,last=part.segments.at(-1).mon;
   const scope=expand?{...s,codes:part.codes,from:first+"-01",to:last===today.slice(0,7)?today:sellOutMonthEnd(last)}:{...s,...part};
   const built=new Date().toISOString();
   let rows;
   try{rows=await loadPart(scope)}
   catch(e){
    if(!expand)throw e;
    for(const r of await loadPart({...s,...part}))result.push(r);
    continue;
   }
   for(const r of rows)if(!expand||r.day>=part.from&&r.day<=part.to)result.push(r);
   if(detail)try{await publish(scope,expand?employeeMonthSegments(scope.from,scope.to,today):part.segments,rows,built)}
    catch(e){logger.warn("EMPLOYEE_HISTORY_WRITE",e.code||e.name)}
  }
  return employeeMonthlyRows(result);
 }
 // Calentar el mes actual y los 48 cierres con una sola consulta de origen a la vez.
 // Priorizar meses sin cobertura y refrescar también las rectificaciones.
 async function warm(){
  if(busy||inflight.size)return false;
  busy=true;
  let progress=false;
  try{
   const today=now(),current=today.slice(0,7);
   for(const source of await sourceScopes()){
    if(!IDENT.test(source.schema)||!IDENT.test(source.slug))continue;
    const codes=[...new Set(source.farms.map(f=>String(f.code||"").trim().toUpperCase()).filter(Boolean))].sort();
    if(!codes.length||!await ensure(source.schema))continue;
    const {rows}=await pool.query({text:`SELECT mon,last_day::text,site,extract(epoch FROM (now()-built))/60 age
     ${refreshUnlinkedCategories?",(jsonb_array_length(monthly_totals)>0 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(monthly) AS r WHERE r->>'kind'='category')) AS unlinked":""}
     FROM ${table(source.schema)} WHERE tenant=$1 AND site=ANY($2::text[]) AND mon BETWEEN $3 AND $4`,
     values:[source.slug,codes,monthOffset(today,-48),current],query_timeout:8000});
    const byMonth=new Map();
    for(const r of rows){if(!byMonth.has(r.mon))byMonth.set(r.mon,[]);byMonth.get(r.mon).push(r)}
    const candidates=Array.from({length:49},(_,i)=>{
     const mon=monthOffset(today,-i),to=i===0?today:sellOutMonthEnd(mon);
     const matching=new Map((byMonth.get(mon)||[]).filter(r=>r.last_day===to).map(r=>[r.site,r]));
     const ageLimit=i===0?currentRefreshMinutes:i===1?180:2880;
     const dueCodes=codes.filter(code=>!matching.has(code)||Number(matching.get(code).age)>=(matching.get(code).unlinked?Math.min(360,ageLimit):ageLimit));
     const missing=matching.size!==codes.length;
     return {mon,to,missing,i,due:dueCodes.length>0,codes:dueCodes};
    }).filter(r=>r.due&&Date.now()-(attempted.get(source.slug+"|"+r.mon)||0)>300000)
     .sort((a,b)=>Number(b.i===0)-Number(a.i===0)||Number(b.i===12)-Number(a.i===12)||Number(b.missing)-Number(a.missing)||a.i-b.i);
    const next=candidates[0];
    if(!next)continue;
    const attemptKey=source.slug+"|"+next.mon;
    attempted.set(attemptKey,Date.now());
    // Si el origen no puede procesar todas las farmacias antes del límite,
    // reducir el lote en los siguientes ciclos y publicar cada avance.
    const batch=next.codes.slice(0,batchSizes.get(source.slug)??next.codes.length);
    const s={schema:source.schema,tenant:source.slug,codes:batch,from:next.mon+"-01",to:next.to};
    try{
     const built=new Date().toISOString(),segments=employeeMonthSegments(s.from,s.to,today);
     const result=await raw(s,true);
     await publish(s,segments,result,built);
     if(batch.length<next.codes.length)attempted.delete(attemptKey);
     progress=true;
     logger.info("EMPLOYEE_MONTH",s.tenant,next.mon);
     // Retención acotada; los períodos antiguos siguen consultando origen.
     if(next.i===0)await pool.query(`DELETE FROM ${table(s.schema)} WHERE tenant=$1 AND mon<$2`,[s.tenant,monthOffset(today,-48)]);
    }catch(e){
     if(batch.length>1&&(e.code==="57014"||/timeout/i.test(e.message))){
      batchSizes.set(source.slug,Math.ceil(batch.length/2));
      attempted.delete(attemptKey);
     }
     logger.warn("EMPLOYEE_MONTH",source.slug,next.mon,e.code||e.name);
    }
   }
  }catch(e){logger.warn("EMPLOYEE_HISTORY_WARM",e.code||e.name)}
  finally{busy=false}
  return progress;
 }
 function start({initialDelay=45000,progressDelay=30000,idleDelay=120000}={}){
  const cycle=async()=>{
   const progress=await warm();
   setTimeout(cycle,progress?progressDelay:idleDelay).unref();
  };
  // No competir con todos los históricos durante el arranque.
  setTimeout(cycle,initialDelay).unref();
 }
 return {read,warm,start};
}
