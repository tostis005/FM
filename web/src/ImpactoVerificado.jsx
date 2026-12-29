import React,{useEffect,useState} from "react";
import {ArrowRight} from "lucide-react";
import {euro,integer} from "./localeES.js";
import "./centroTrabajo.css";

const labels={ahorro_verificado:"Ahorro verificado",margen_verificado:"Mejora de margen",capital_liberado:"Capital liberado"};
export default function ImpactoVerificado({clientSlug,period,reloadKey,pharmacies=[],pharmacyIds=[],onNavigate,canNavigate}){
 const permitted=canNavigate?.("rentabilidad-retorno");
 const ids=(pharmacyIds.length?pharmacyIds:pharmacies.map(p=>p.id)).join(",");
 const [data,setData]=useState(null);
 const query=new URLSearchParams({recurso:"resultados",resumen:"1",farmacias:ids,desde:period.from,hasta:period.to}).toString();
 const scope=JSON.stringify([clientSlug,query,reloadKey]);
 useEffect(()=>{
  if(!permitted||!ids||!period.valid)return;
  const ctrl=new AbortController();
  fetch("/api/operativa?"+query,{credentials:"same-origin",cache:"no-store",signal:ctrl.signal,
   headers:{"X-Farmetrica-Cliente":clientSlug}}).then(async res=>{
   if(!res.ok)throw Error();
   const {items}=await res.json();
   if(!Array.isArray(items))throw Error();
   if(!ctrl.signal.aborted)setData({scope,items});
  }).catch(()=>{if(!ctrl.signal.aborted)setData({scope,error:true})});
  return ()=>ctrl.abort();
 },[scope,permitted,period.valid]);
 if(!permitted||!ids||!period.valid)return null;
 const current=data?.scope===scope?data:null;
 const items=current?.items||[];
 return <section className="card fm-verified-impact">
  <div className="section-heading"><h2 title="Resultados por fecha de cierre de la comparación">Impacto verificado</h2>
   <button type="button" className="btn btn-secondary" onClick={()=>onNavigate?.("rentabilidad-retorno")}>
    Consultar evidencia <ArrowRight size={16}/></button>
  </div>
  {!current?<p role="status">Consultando…</p>:current.error?<p role="alert">Resultados no disponibles</p>:
   !items.length?<p>Sin resultados verificados en el período</p>:
   <div className="kpi-grid small-kpis">
    {items.map(item=><div key={item.tipo} className="card"><span>{labels[item.tipo]}</span>
     <strong>{euro(item.importe)}</strong></div>)}
    <div className="card"><span>Resultados contrastados</span>
     <strong>{integer(items.reduce((n,item)=>n+item.cantidad,0))}</strong></div>
   </div>}
 </section>;
}
