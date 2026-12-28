const DAY=86400000;
function windows(from,to){
 const start=Date.parse(from),end=Date.parse(to);
 const iso=t=>new Date(t).toISOString().slice(0,10);
 const list=[];
 for(let t=start;t<=end;t+=28*DAY)list.push([iso(t),iso(Math.min(t+27*DAY,end))]);
 return list;
}

// Never count a repeated boundary day when one comparison period is shorter.
export async function loadSellOut(query,request,progress,preview){
 const a=windows(query.desde,query.hasta),b=windows(query.base,query.end);
 if([["desde","hasta"],["base","end"]].some(([lo,hi])=>Date.parse(query[hi])-Date.parse(query[lo])>1096*DAY))throw Error("Selecciona hasta tres años por período.");
 const totals=new Map(),length=Math.max(a.length,b.length);
 for(let i=0;i<length;i++){
  progress(i+1,length);
  const [desde,hasta]=a[i]||[query.hasta,query.hasta];
  const [base,end]=b[i]||[query.end,query.end];
  const rows=await request({...query,desde,hasta,base,end});
  for(const row of rows){
   if(row.p===0&&!a[i]||row.p===1&&!b[i])continue;
   const key=JSON.stringify([row.p,row.site,row.mon,row.brand,row.product,row.lab]);
   const existing=totals.get(key);
   if(!existing){totals.set(key,{...row});continue}
   if(row.p==null)continue;
   for(const k of ["gross","net","cost","units"]){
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
