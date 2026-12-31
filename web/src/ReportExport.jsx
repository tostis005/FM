import React,{createContext,useContext,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {Download,X} from "lucide-react";
import {notifyActivity} from "./activityAudit.js";
import "./ReportExport.css";

export const ExportScope=createContext(null);
export function ReportExport({name,data,kind="chart",disabled=false,remote,colors,visualTable=false,excelExport}){
 const scope=useContext(ExportScope),button=useRef(),latest=useRef(),cancel=useRef(false);
 latest.current={remote,data,disabled};
 const [open,setOpen]=useState(false),[progress,setProgress]=useState(""),[error,setError]=useState("");
 if(!scope)return null;
 const page=kind==="page",table=kind==="table",iconOnly=!page&&(!table||visualTable);
 async function collect(){
  const first=latest.current.remote;
  if(!first||!first.pageSize||first.total<=first.pageSize)return data();
  const rows=[];
  try{
   for(let n=1;n<=Math.ceil(first.total/first.pageSize);n++){
    setProgress("Recuperando filas "+rows.length+" de "+first.total);
    if(latest.current.remote.page!==n){
     const previous=latest.current.data;
     first.onPageChange(n);
     const start=Date.now();
     do{
      await new Promise(resolve=>setTimeout(resolve,120));
      if(cancel.current||!button.current)throw Error("Exportación cancelada");
      if(Date.now()-start>120000)throw Error("Tiempo agotado al recuperar la página "+n);
     }while(latest.current.disabled||latest.current.remote.page!==n||latest.current.data===previous);
     await new Promise(resolve=>setTimeout(resolve,160));
     while(latest.current.disabled){
      if(cancel.current||!button.current||Date.now()-start>120000)throw Error("No se pudo recuperar la página "+n);
      await new Promise(resolve=>setTimeout(resolve,150));
     }
    }
    const chunk=latest.current.data();
    if(cancel.current||!button.current)throw Error('Exportación cancelada');
    if(latest.current.remote.total!==first.total||chunk.length-1!==Math.min(first.pageSize,first.total-rows.length+(n>1?1:0)))throw Error("Resultados incompletos. Actualiza la consulta.");
    for(const row of chunk.slice(n===1?0:1))rows.push(row);
   }
   return rows;
  }finally{if(button.current&&latest.current.remote.page!==first.page)first.onPageChange(first.page)}
 }
 async function run(format){
  setError("");setProgress("Preparando informe…");cancel.current=false;
  try{
   const module=await import("./reportFiles.js");
   const target=page?document.querySelector("main.main-content"):visualTable?button.current?.closest(".card")||button.current?.parentElement:button.current?.parentElement;
   const rows=["CSV","Excel"].includes(format)?await collect():null;
   if(!button.current||cancel.current)return;
   if(rows&&rows.length<2)throw Error("No hay filas para exportar.");
   if(format==="Excel"&&excelExport)await excelExport();
   else await module.deliver({format,target,rows,name,scope,colors:colors?.(),page});
   notifyActivity("export_requested",scope.page,rows?rows.length-1:null);setOpen(false);
  }catch(e){setError(e.message||"No se pudo exportar el informe.")}
  finally{setProgress("")}
 }
 return <><button ref={button} disabled={disabled} type="button" className={"fm-export fm-export-"+(iconOnly?"chart":kind)} aria-haspopup="dialog" aria-expanded={open} aria-label={"Exportar "+name} title={"Exportar "+name} onClick={()=>{setError("");setOpen(true)}}><Download size={16}/>{page?"Exportar / Imprimir":table&&!visualTable?"Exportar datos":null}</button>
 {open&&createPortal(<div className="fm-export-mask" onClick={e=>{if(e.target===e.currentTarget&&!progress)setOpen(false)}} onKeyDown={e=>{if(e.key==="Escape"&&!progress)setOpen(false)}}>
 <div role="dialog" aria-modal="true" aria-label={"Exportar "+name} className="fm-export-dialog">
 <button type="button" autoFocus aria-label="Cerrar" disabled={!!progress} onClick={()=>setOpen(false)}><X size={18}/></button>
 <strong>{name}</strong>
 {page&&<small>Contenido de la vista actual, con las filas visibles de cada tabla. Para todas las filas usa Exportar datos.</small>}
 {visualTable&&<small>PDF, PNG e impresión incluyen las filas visibles. CSV y Excel incluyen los resultados filtrados.</small>}
 {table&&!visualTable&&<small>Resultados filtrados{remote?" · Se recorrerán las páginas y se restaurará la actual":""}</small>}
 {(page?["Imprimir","PDF","PNG"]:table?visualTable?["CSV","Excel","PNG","PDF","Imprimir"]:["CSV","Excel"]:["CSV","Excel","PNG","PDF"]).map(f=><button type="button" disabled={!!progress} key={f} onClick={()=>run(f)}>{f}</button>)}
 {progress&&<span role="status">{progress}</span>}{progress.startsWith("Recuperando")&&<button type="button" onClick={()=>cancel.current=true}>Cancelar</button>}
 {error&&<span role="alert">{error}</span>}</div></div>,document.body)}</>;
}

export async function reportPages(path,client,params){
 const all=[],query=new URLSearchParams(params);
 let total;
 for(let page=1;;page++){
  query.set("pagina",String(page));
  const response=await fetch(path+"?"+query,{credentials:"same-origin",cache:"no-store",headers:{"X-Farmetrica-Cliente":client},signal:AbortSignal.timeout(120000)});
  const body=await response.json();
  if(!response.ok||!Array.isArray(body.rows))throw Error(body.error||"No se han podido descargar los datos");
  if(body.total!=null){
   if(total!=null&&total!==Number(body.total))throw Error("Han cambiado los resultados. Actualiza el informe.");
   total=Number(body.total);
  }
  all.push(...body.rows);
  if(total!=null?all.length===total:!body.hasMore)return all;
  if(!body.rows.length||all.length>total)throw Error("No se han podido recuperar todas las filas.");
 }
}

export function TableDownload({name}){
 const ref=useRef();
 const scope=useContext(ExportScope);
 if(!scope)return null;
 return <caption ref={ref} className="fm-export-caption"><ReportExport name={name} kind="table" data={()=>{
  const table=ref.current.closest("table");
  return [...table.rows].filter(row=>!row.matches(".smart-filter-row,[aria-hidden=true]")).map(row=>[...row.cells].flatMap(cell=>{
   const field=cell.querySelector("input:not([type=hidden]):not([type=password]),select");
   return [field?.selectedOptions?.[0]?.text??field?.value??cell.innerText,...Array(cell.colSpan-1).fill("")];
  }));
 }}/></caption>
}
