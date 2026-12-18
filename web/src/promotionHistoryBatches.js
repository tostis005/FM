// Las peticiones de 500 CN deben evitar un único escaneo y timeout pesado.
// Concurrencia limitada para no saturar las seis conexiones de PostgreSQL.
export const PROMOTION_CN_BATCH_SIZE=100;

export async function requestPromotionBatches(items,request,{batchSize=PROMOTION_CN_BATCH_SIZE,concurrency=2}={}){
 const unique=[...new Set(items||[])];
 if(!unique.length)return [];
 if(!Number.isInteger(batchSize)||batchSize<1||!Number.isInteger(concurrency)||concurrency<1)
  throw Error("Tamaño o concurrencia de consulta inválidos");
 const chunks=[];
 for(let i=0;i<unique.length;i+=batchSize)chunks.push(unique.slice(i,i+batchSize));
 const results=new Array(chunks.length);
 let cursor=0,failed=false;
 const worker=async()=>{
  while(!failed&&cursor<chunks.length){
   const index=cursor++;
   try{results[index]=await request(chunks[index],index,chunks.length);}
   catch(error){failed=true;throw error;}
  }
 };
 await Promise.all(Array.from({length:Math.min(concurrency,chunks.length)},worker));
 return results;
}

function addValues(target,values){
 for(const [id,raw] of Object.entries(values||{})){
  const n=Number(raw);
  if(Number.isFinite(n))target[id]=(target[id]||0)+n;
 }
}

export async function loadPromotionHistoryInBatches(cns,fetchBatch,{pharmacyIds=[]}={}){
 const blocks=await requestPromotionBatches(cns,fetchBatch);
 return mergePromotionHistoryBlocks(blocks,pharmacyIds);
}

function mergePromotionHistoryBlocks(blocks,pharmacyIds){
 const periods={},amounts={},stock={},stockPartial=new Set();
 const requested=pharmacyIds.map(String);
 let stockUnavailable=false,stockUpdatedAt=null;
 for(const block of blocks){
  for(const [period,byPharmacy] of Object.entries(block?.periods||{})){
   if(!periods[period])periods[period]={};
   addValues(periods[period],byPharmacy);
  }
  for(const [period,byPharmacy] of Object.entries(block?.amounts||{})){
   if(!amounts[period])amounts[period]={};
   addValues(amounts[period],byPharmacy);
  }
  // No borrar el stock de una farmacia porque una de sus referencias no
  // tenga stock_actual; conservar el conocido, pero rotularlo «parcial».
  addValues(stock,block?.stock);
  for(const id of block?.stockMissingPharmacyIds||[])stockPartial.add(String(id));
  if(block?.stockUnavailable){
   stockUnavailable=true;
   for(const id of requested.length?requested:Object.keys(stock))stockPartial.add(String(id));
  }
  const stamp=block?.stockUpdatedAt;
  if(stamp&&Number.isFinite(Date.parse(stamp))&&
     (!stockUpdatedAt||Date.parse(stamp)<Date.parse(stockUpdatedAt)))
   stockUpdatedAt=stamp;
 }
 return {periods,amounts,stock,stockUnavailable,stockUpdatedAt,
  stockPartialPharmacyIds:[...stockPartial]};
}


// Las ventas y el stock se cargan como trabajos independientes con un máximo
// de dos solicitudes en vuelo. No volver a sumar un lote que ya terminó.
const retryableStatus=new Set([408,429,502,503,504]);
const isTimeout=error=>error?.status===504||error?.code==="PROMOTION_QUERY_TIMEOUT";
const isTransient=error=>isTimeout(error)||retryableStatus.has(error?.status)||error instanceof TypeError;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const aborted=signal=>signal?.aborted;
function checkAbort(signal){
 if(aborted(signal))throw signal.reason||new DOMException("Aborted","AbortError");
}
function isMap(value){return value!==null&&typeof value==="object"&&!Array.isArray(value);}
function validSection(data,section,periodIds){
 if(section==="sales")return isMap(data?.periods)&&isMap(data?.amounts)&&
  periodIds.every(id=>isMap(data.periods[id])&&isMap(data.amounts[id]));
 return isMap(data?.stock)&&typeof data.stockUnavailable==="boolean";
}

export async function loadResilientPromotionHistory(cns,fetchSection,{
 pharmacyIds=[],periodIds=[],signal,onProgress=()=>{},resume,
 batchSize=PROMOTION_CN_BATCH_SIZE,minBatchSize=25,concurrency=2,pause=sleep
}={}){
 if(!Number.isInteger(batchSize)||batchSize<1||!Number.isInteger(minBatchSize)||minBatchSize<1||
    !Number.isInteger(concurrency)||concurrency<1||concurrency>2)
  throw Error("Configuración inválida de consulta de promociones");
 const unique=[...new Set(cns||[])],total=unique.length;
 const blocks=resume?[...resume.blocks]:[];
 const failed=[];
 const tasks=resume?resume.failed.map(({section,cns,excludeCns})=>({section,cns,excludeCns})):[];
 if(!resume)for(let i=0;i<total;i+=batchSize){
  const chunk=unique.slice(i,i+batchSize);
  for(const section of ["stock","sales"])tasks.push({section,cns:chunk});
 }
 const counts=section=>{
  const loaded=blocks.filter(b=>b.section===section).reduce((n,b)=>n+b.cns.length,0);
  const errors=failed.filter(b=>b.section===section);
  const failedCount=errors.reduce((n,b)=>n+b.cns.length,0);
  return {loaded,failed:failedCount,done:loaded+failedCount===total,
   complete:loaded===total,error:errors[0]?.error||""};
 };
 function snapshot(){
  const salesStatus=counts("sales"),stockStatus=counts("stock");
  const aggregate=mergePromotionHistoryBlocks(blocks.map(({section,data})=>
   section==="sales"?{periods:data.periods,amounts:data.amounts}:
    {stock:data.stock,stockUnavailable:data.stockUnavailable,stockUpdatedAt:data.stockUpdatedAt,
     stockMissingPharmacyIds:data.stockMissingPharmacyIds}),pharmacyIds);
  if(stockStatus.failed){
   aggregate.stockUnavailable=true;
   aggregate.stockPartialPharmacyIds=[...new Set([...aggregate.stockPartialPharmacyIds,...pharmacyIds.map(String)])];
  }
  return {...aggregate,total,salesStatus,stockStatus,done:salesStatus.done&&stockStatus.done,
   resume:{blocks:[...blocks],failed:[...failed]}};
 }
 function progress(){if(!aborted(signal))onProgress(snapshot());}
 async function run(task){
  checkAbort(signal);
  try{
   let data;
   for(let attempt=0;;attempt++){
    try{
     data=await fetchSection(task.cns,task.section,task.excludeCns||[]);
     if(!validSection(data,task.section,periodIds))
      throw Error("El servidor no devolvió los datos esperados.");
     break;
    }catch(error){
     checkAbort(signal);
     // Un timeout de consulta grande se reintenta directamente en dos
     // mitades. Los problemas de conexión se reintentan una sola vez;
     // no multiplicar tráfico si la base de datos está indisponible.
     if(isTimeout(error)&&task.cns.length>minBatchSize)throw error;
     if(attempt||!isTransient(error))throw error;
     await pause(750);
     checkAbort(signal);
    }
   }
   checkAbort(signal);
   blocks.push({...task,data});progress();
  }catch(error){
   checkAbort(signal);
   if(isTimeout(error)&&task.cns.length>minBatchSize){
    const mid=Math.ceil(task.cns.length/2);
    const left=task.cns.slice(0,mid);
    await run({...task,cns:left});
    // Un mismo ID de Farmatic puede pertenecer a dos CN. Al partir el
    // bloque, el servidor excluye las claves ya asignadas a la mitad anterior.
    await run({...task,cns:task.cns.slice(mid),excludeCns:[...(task.excludeCns||[]),...left]});
   }else{
    failed.push({...task,error:error?.message||"Consulta no disponible"});progress();
   }
  }
 }
 let cursor=0;
 const worker=async()=>{while(cursor<tasks.length){checkAbort(signal);await run(tasks[cursor++]);}};
 progress();
 // Esperar a ambos trabajadores también si se cancela; no lanzar más tareas
 // ni publicar resultados de una selección de productos que ya cambió.
 const settled=await Promise.allSettled(Array.from({length:Math.min(concurrency,tasks.length)},worker));
 checkAbort(signal);
 const rejected=settled.find(r=>r.status==="rejected");
 if(rejected)throw rejected.reason;
 return snapshot();
}
