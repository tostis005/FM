import React,{useEffect,useState} from "react";
import {ReportExport} from "./ReportExport.jsx";
import SalesCardHeading from "./SalesCardHeading.jsx";
import {Users} from "lucide-react";
import {euro} from "./localeES.js";

const months="Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre".split(" ");
const halves=[1,2],steps=[0,1,2];
const layout={display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(155px,1fr))",gap:12,margin:"12px 0"};
export default function EmployeeReview({employee,clientSlug,year}){
 const [record,set]=useState(null),[edit,editing]=useState(false),[busy,saving]=useState(false),[error,warn]=useState("");
 const url="/api/tenant/empleados/evaluacion?"+new URLSearchParams({site:employee.pharmacyId,seller:employee.sellerId,year});
 async function request(body,signal){
  const res=await fetch(url,{method:body?"PUT":"GET",signal,cache:"no-store",
   headers:{"X-Farmetrica-Cliente":clientSlug,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  const response=await res.json();
  if(!res.ok)throw Error(response.error||"No se pudo acceder a la ficha");
  return response;
 }
 useEffect(()=>{
  const c=new AbortController();
  request(null,c.signal).then(set).catch(e=>{if(!c.signal.aborted)warn(e.message)});
  return ()=>c.abort();
 },[url,clientSlug]);
 if(!record)return <p role="status">{error||"Consultando ficha anual…"}</p>;
 const d=edit||record.data;
 function field(k,label,type="text"){
  const value=d[k]??"";
  const props={style:{width:"100%",minWidth:0,padding:7,border:"1px solid #cbded8",borderRadius:7},value,maxLength:2000,
   onChange:e=>editing({...d,[k]:e.target.value})};
  return <label key={k} style={{display:"grid",gap:5,minWidth:0,alignContent:"start",overflowWrap:"anywhere"}}>
   <small>{label}</small>{edit?(type==="area"?<textarea {...props}/>:<input type={type} {...props} min={type==="number"?0:undefined}
    max={k==="paidThrough"?12:undefined} step={k==="paidThrough"?1:0.01}/>):<strong style={{whiteSpace:"pre-wrap"}}>{value===""?"—":type==="number"&&k!=="paidThrough"?euro(Number(value)):value}</strong>}
  </label>;
 }
 const sum=list=>list.reduce((n,v)=>n+Math.round(Number(v||0)*100),0)/100;
 const pluses=months.map((_,i)=>d["month"+i]);
 const fixed=sum([...pluses,d.extra]);
 const paid=sum(pluses.slice(0,Number(d.paidThrough||0)));
 const awarded=sum(halves.map(h=>d[h+"_award"]));
 const potential=sum(halves.map(h=>Math.max(Number(d[h+"_award"]||0),...steps.map(i=>Number(d[h+"_bonus"+i]||0)))));
 const totals=[["Pluses hasta el mes indicado",d.paidThrough?paid:null],["Pluses anuales",sum(pluses)],["Total con incentivos reconocidos",fixed+awarded],["Máximo anual",fixed+potential]];
 const title="Ficha anual · "+employee.name+" · "+employee.pharmacy+" · "+year;
 async function save(e){
  e.preventDefault();saving(true);warn("");
  try{set(await request({version:record.version,data:d}));editing(false)}
  catch(e){warn(e.message)}finally{saving(false)}
 }
 return <section className="card fm-so-family">
  {!edit&&<ReportExport name={title} data={()=>[["Concepto","Valor"],["Empleado",employee.name],["Farmacia",employee.pharmacy],["Año",year],
   ["Alta",d.joined],["Categoría principal",d.category],["Farmacia principal",d.site],["Rotación",d.rotation],
   ...months.map((m,i)=>[m,pluses[i]?Number(pluses[i]):null]),["Último mes abonado",d.paidThrough],[d.extraLabel||"Otros pluses",d.extra],
   ...halves.flatMap(h=>[["Objetivo "+h,d[h+"_goal"]],["Resultado "+h,d[h+"_result"]],["Reconocido "+h,d[h+"_award"]],
    ...steps.flatMap(i=>[["Semestre "+h+" · ticket "+(i+1),d[h+"_target"+i]],["Incentivo "+(i+1),d[h+"_bonus"+i]]])]),...totals,["Notas",d.notes]]}/>}
  <SalesCardHeading icon={Users} title={title}/>
  <small>Información de administración · Importes anuales independientes del período de ventas.</small>
  <form onSubmit={save}>
   <fieldset disabled={busy} style={{border:0,padding:0,minWidth:0}}>
    <div style={layout}>{field("joined","Alta en la empresa","date")}{field("category","Categoría principal")}{field("site","Farmacia principal")}{field("rotation","Rotación")}</div>
    {halves.map(h=><div key={h} style={{breakInside:"avoid"}}>
     <h3>{h}º semestre</h3>
     <div style={layout}>{field(h+"_goal","Objetivo y mantenimiento","area")}{field(h+"_result","Resultado / conseguido","area")}{field(h+"_award","Incentivo reconocido (€)","number")}</div>
     <div style={layout}>{steps.map(i=><div key={i}>{field(h+"_target"+i,"Ticket objetivo "+(i+1)+" (€)","number")}{field(h+"_bonus"+i,"Incentivo "+(i+1)+" (€)","number")}</div>)}</div>
    </div>)}
    <h3>Pluses mensuales (€)</h3>
    <div style={layout}>{months.map((m,i)=>field("month"+i,m,"number"))}</div>
    <div style={layout}>{field("paidThrough","Último mes abonado (0–12)","number")}{field("extraLabel","Otros conceptos")}{field("extra","Otros pluses (€)","number")}</div>
    {field("notes","Observaciones e incidencias","area")}
    {Object.values(d).some(Boolean)&&<div style={layout}>{totals.map(([k,v])=><div key={k}><small>{k}</small><br/><strong>{v==null?"—":euro(v)}</strong></div>)}</div>}
    <small>El máximo suma los pluses indicados y el mayor incentivo de cada semestre. Solo se suman importes registrados.</small>
    {error&&<p role="alert">{error}</p>}
    <div className="fm-so-controls">
     {edit?<><button type="submit" className="btn btn-primary">{busy?"Guardando…":"Guardar ficha"}</button>
      <button type="button" className="btn btn-secondary" onClick={()=>{editing(false);warn("")}}>Cancelar</button></>:
      <button type="button" className="btn btn-secondary" onClick={()=>editing({...record.data})}>Editar ficha</button>}
    </div>
   </fieldset>
  </form>
 </section>;
}
