const DAY=86400000;
function windows(from,to,size){
 const start=Date.parse(from),end=Date.parse(to);
 const iso=t=>new Date(t).toISOString().slice(0,10);
 const list=[];
 // Keep historical months intact on retries so the API can reuse their aggregates.
 for(let t=start;t<=end;){
  const first=new Date(t);
  const stop=size===366?Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+12,1):
   size===84?Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+3,1):t+size*DAY;
  list.push([iso(t),iso(Math.min(stop-DAY,end))]);
  t=stop;
 }
 return list;
}

// Never count a repeated boundary day when one comparison period is shorter.
export async function loadSellOut(query,request,progress,preview,size=28){
 const a=windows(query.desde,query.hasta,size),b=windows(query.base,query.end,size);
 if([["desde","hasta"],["base","end"]].some(([lo,hi])=>Date.parse(query[hi])-Date.parse(query[lo])>1096*DAY))throw Error("Selecciona hasta tres años por período.");
 const totals=new Map(),length=Math.max(a.length,b.length);
 for(let i=0;i<length;i++){
  progress(i+1,length);
  const [desde,hasta]=a[i]||[query.hasta,query.hasta];
  const [base,end]=b[i]||[query.end,query.end];
  const part={...query,desde,hasta,base,end};
  let rows;
  try{rows=await request(part)}
  catch(e){
   if(size<=28||![502,504].includes(e.status))throw e;
   rows=await loadSellOut(part,request,()=>{},null,size>100?84:28);
  }
  // El panel ya entrega un único registro por producto o dimensión.
  // Sólo hacen falta claves y copias para combinar varios tramos.
  if(length===1&&query.parte==="productos")return rows;
  for(const row of rows){
   if(row.p===0&&!a[i]||row.p===1&&!b[i])continue;
   const key=JSON.stringify([row.p,row.site,row.mon,row.brand,row.product,row.lab]);
   const existing=totals.get(key);
   if(!existing){totals.set(key,{...row});continue}
   if(row.p==null)continue;
   for(const k of ["gross","net","farmatic","cost","units"]){
    existing[k]=existing[k]==null||row[k]==null?null:existing[k]+row[k];
   }
  }
  if(preview&&i<length-1&&a[i]){
   const complete=[];
   for(const r of totals.values())if(r.p===0&&r.mon)complete.push({...r});
   preview(complete,hasta);
  }
 }
 return [...totals.values()];
}
