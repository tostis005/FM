import React,{useEffect,useState} from "react";
import {euro,quantity,percentage,dateES} from "./localeES.js";
import {ReportExport} from "./ReportExport.jsx";

function yearBack(day){
 const d=new Date(day+"T00:00:00Z");
 d.setUTCFullYear(d.getUTCFullYear()-1);
 if(day.endsWith("02-29"))d.setUTCDate(0);
 return d.toISOString().slice(0,10);
}
const change=(a,b)=>a!=null&&b>0?100*(a-b)/b:null;
const delta=x=>x==null?"Sin base":(x>0?"+":"")+percentage(x);
const color=x=>x>0?"up":x<0?"down":"";
export default function BusinessOverview({sales,pharmacies,clientSlug,reloadKey}){
 const [prior,setPrior]=useState(null);
 const {sites,kpis,from,to}=sales;
 const ids=sites.map(r=>r.id).join(",");
 const compare=Date.parse(to)-Date.parse(from)<366*86400000;
 const desde=yearBack(from),hasta=yearBack(to);
 useEffect(()=>{
  if(!compare)return;
  const controller=new AbortController();
  const query=new URLSearchParams({desde,hasta,soloVentas:"1",farmacias:ids});
  if(reloadKey)query.set("refrescar","1");
  fetch("/api/analytics/dashboard/consolidados?"+query,{headers:{"X-Farmetrica-Cliente":clientSlug},
   signal:controller.signal,cache:"no-store"}).then(async response=>{
   if(!response.ok)throw Error();
   const data=await response.json();
   if(!data.sales?.sites)throw Error();
   if(!controller.signal.aborted)setPrior(data.sales);
  }).catch(()=>{if(!controller.signal.aborted)setPrior({error:true})});
  return ()=>controller.abort();
 },[clientSlug,ids,desde,hasta,compare,reloadKey]);
 const reference=new Map(prior?.sites?.map(s=>[String(s.id),s]));
 const rows=sites.map(r=>{
  const previous=reference.get(String(r.id));
  const name=pharmacies.find(p=>String(p.id)===String(r.id))?.name||"Establecimiento "+r.id;
  const base=previous?.hasSales?previous.ventas:null;
  return {...r,name,base,growth:change(r.ventas,base),
   share:kpis.ventas>0&&r.ventas!=null?r.ventas*100/kpis.ventas:null};
 }).sort((a,b)=>(b.ventas??-Infinity)-(a.ventas??-Infinity));
 const base=prior?.sites?.some(s=>s.hasSales)?prior.kpis.ventas:null;
 const growth=change(kpis.ventas,base);
 return <section className="card fm-home-sites">
  <ReportExport name="Ventas por establecimiento" disabled={compare&&!prior} data={()=>[
   ["Establecimiento","PVP con descuento","Peso (%)","Unidades","Compras",...(compare?["Ventas año anterior","Variación (%)"]:[])],
   ...rows.map(r=>[r.name,r.ventas,r.share,r.unidades,r.compras,...(compare?[r.base,r.growth]:[])])]}/>
  <h2>Ventas por establecimiento</h2>
  {compare&&<div className="fm-home-change">
   <span>Año anterior · {dateES(desde)} – {dateES(hasta)}</span>
   {!prior?"Consultando…":prior.error?"Comparativa no disponible":base==null?"Sin histórico":
    <><strong>{euro(base)}</strong>{kpis.ventas!=null&&<b className={color(growth)}>{delta(growth)} · {euro(kpis.ventas-base)}</b>}</>}
  </div>}
  {rows.map(r=><div key={r.id} className="fm-home-site">
   <div><strong>{r.name}</strong><strong>{r.ventas==null?"Datos incompletos":euro(r.ventas)}</strong></div>
   {r.share!=null&&<div className="fm-home-track"><i style={{width:Math.min(100,Math.max(0,r.share))+"%"}}/></div>}
   <div className="fm-home-facts">
    {r.share!=null&&<span>{percentage(r.share)} del total</span>}
    <span>{quantity(r.unidades)} uds.</span>
    {r.compras!=null&&<span>Compras {euro(r.compras)}</span>}
    {prior?.sites&&<b className={color(r.growth)} title={r.base==null?"Sin histórico":"Año anterior · "+euro(r.base)}>{delta(r.growth)} interanual</b>}
   </div>
  </div>)}
 </section>;
}
