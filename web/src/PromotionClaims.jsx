import React,{useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,Download,FileText,Plus,RefreshCw} from "lucide-react";
import ListTable from "./ListTable.jsx";
import {ReportPageHeader} from "./ReportControls.jsx";
import LaboratoryPicker from "./LaboratoryPicker.jsx";
import {loadPromotionClaims,savePromotionClaim,downloadPromotionClaim,loadPromotionLaboratories,loadTicketLines} from "./farmaciasApi.js";
import {matchPromotionLaboratory} from "./promotionLaboratories.js";
import {preparePromotionLabExport} from "./laboratoryExport.js";
import {buildLabSalesExcel} from "./exportaciones.js";
import {civilToday} from "./promotionLifecycle.js";
import {CLAIM_STATE_LABELS,CLAIM_FILE_ACCEPT,claimAmountCents,claimAmountInput,claimMoney,claimTotals,outstandingCents,validateClaimForm,suggestedClaimCents,CLAIM_METHOD_LABELS,paymentCents} from "./promotionClaimsModel.js";
import "./PromotionClaims.css";

const empty=()=>({id:crypto.randomUUID(),origin:"manual",promotionId:"",concept:"",laboratoryKey:"",
 laboratory:"",from:"",to:"",amount:"",paid:"0.00",status:"pendiente",notes:"",sentOn:"",payments:[]});
const day=value=>value?String(value).slice(0,10):"";
const dateLabel=value=>value?day(value).split("-").reverse().join("/"):"—";

export default function PromotionClaims({clientSlug,promotions=[],pharmacies=[],warehouses=[],timeZone,
 initialPromotionId="",canCreate=false,canEdit=false,canExport=false}){
 const [rows,setRows]=useState([]),[loading,setLoading]=useState(true),[listError,setListError]=useState("");
 const [labs,setLabs]=useState([]),[labLoading,setLabLoading]=useState(true),[labError,setLabError]=useState("");
 const [reload,setReload]=useState(0),[labReload,setLabReload]=useState(0);
 const [form,setForm]=useState(null),[file,setFile]=useState(null),[generated,setGenerated]=useState(false);
 const [suggested,setSuggested]=useState(null);
 const [fileInputKey,setFileInputKey]=useState(0),[busy,setBusy]=useState(false),[progress,setProgress]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const initialHandled=useRef(false);
 const today=()=>civilToday(new Date(),timeZone);
 useEffect(()=>{
  const controller=new AbortController();
  setLoading(true);setListError("");
  loadPromotionClaims(clientSlug,controller.signal).then(result=>{
   if(!controller.signal.aborted)setRows(result.items||[]);
  }).catch(e=>{if(!controller.signal.aborted)setListError(e.message);})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[clientSlug,reload]);
 useEffect(()=>{
  const controller=new AbortController();
  setLabLoading(true);setLabError("");
  loadPromotionLaboratories(clientSlug,controller.signal).then(result=>{
   if(!controller.signal.aborted)setLabs(result.items||[]);
  }).catch(e=>{if(!controller.signal.aborted)setLabError(e.message);})
   .finally(()=>{if(!controller.signal.aborted)setLabLoading(false);});
  return()=>controller.abort();
 },[clientSlug,labReload]);
 useEffect(()=>{
  if(!initialPromotionId||initialHandled.current||loading||listError)return;
  initialHandled.current=true;
  const existing=rows.find(r=>String(r.promotionId)===initialPromotionId);
  if(existing&&canEdit)beginEdit(existing);
  else if(existing)setNotice("La promoción ya tiene seguimiento.");
  else setNotice("No se encontró el abono de esta promoción.");
 },[initialPromotionId,loading,listError,rows,canEdit]);
 // Autocompletar la identidad histórica cuando el maestro tiene una sola coincidencia.
 useEffect(()=>{
  if(!form||form.origin!=="promotion"||form.laboratoryKey||!form.laboratory||!labs.length)return;
  const match=matchPromotionLaboratory(form,labs);
  if(match)setForm(old=>old?.id===form.id&&!old.laboratoryKey?{...old,laboratoryKey:match.key,laboratory:match.name}:old);
 },[labs,form?.id,form?.laboratoryKey,form?.laboratory]);
 const editing=Boolean(form?.revision);
 const currentPromotion=form?.promotionId?promotions.find(p=>String(p.id)===form.promotionId):null;
 const totals=useMemo(()=>claimTotals(rows),[rows]);
 const unknown=rows.filter(r=>r.amountCents==null&&r.status!=="rechazado").length;
 function resetFile(){setFile(null);setGenerated(false);setSuggested(null);setFileInputKey(v=>v+1);}
 function start(){setError("");setNotice("");resetFile();setForm(empty());}
 function beginEdit(row){
  setError("");setNotice("");resetFile();
  setForm({...row,origin:row.promotionId?"promotion":"manual",promotionId:row.promotionId||"",
   laboratoryKey:row.laboratoryKey||"",laboratory:row.laboratory||"",from:row.from||"",to:row.to||"",
   amount:claimAmountInput(row.amountCents),paid:claimAmountInput(row.paidCents),sentOn:row.sentOn||"",
   originalSentOn:row.sentOn,originalStatus:row.status,payments:row.payments||[]});
 }
 function close(){if(busy)return;setForm(null);resetFile();setError("");}
 function update(key,value){
  setForm(old=>{
   const next={...old,[key]:value};
   if(key==="status"){
    if(value==="abonado")next.paid=claimAmountInput(claimAmountCents(next.amount));
    else if(value!=="parcial")next.paid="0.00";
    if(value==="pendiente")next.sentOn="";
    else if(value!=="rechazado"&&!next.sentOn&&!next.originalStatus?.match(/^(reclamado|parcial|abonado)$/))next.sentOn=today();
   }
   if(key==="amount"&&next.status==="abonado")next.paid=claimAmountInput(claimAmountCents(value));
   if(key==="sentOn"&&value&&next.status==="pendiente")next.status="reclamado";
   return next;
  });
 }
 function attach(selected){
  if(!selected)return;
  setFile(selected);setGenerated(false);setSuggested(null);
  setForm(old=>({...old,status:old.status==="pendiente"?"reclamado":old.status,
   sentOn:old.sentOn||(old.status==="pendiente"||!old.fileName?today():"")}));
 }
 async function generate(){
  if(!currentPromotion||busy)return;
  setBusy(true);setError("");setProgress("Preparando ventas de la promoción…");
  try{
   const promo={...currentPromotion,start:form.from,end:form.to};
   const ids=pharmacies.map(f=>String(f.id)).filter(id=>Object.hasOwn(promo.targets||{},id));
   if(!ids.length)throw Error("La promoción no tiene farmacias participantes.");
   const warehouseIds=warehouses.map(w=>String(w.id));
   const establishmentNames=Object.fromEntries([...pharmacies,...warehouses].map(f=>[String(f.id),f.promotionExportName||f.name]));
   const lines=await preparePromotionLabExport(promo,filters=>loadTicketLines(filters,clientSlug),{
    pharmacyIds:ids,warehouseIds,mode:"simulated",
    onProgress:(_p,loaded,total)=>setProgress("Preparando ventas: "+loaded+" de "+total+" líneas…")});
   if(!lines.length)throw Error("No se encontraron ventas promocionadas en este período.");
   const result=await buildLabSalesExcel(promo,lines,{mode:"simulated",establishmentNames});
   if(result.blob.size>15*1024*1024)throw Error("El Excel supera 15 MB. Adjunta un justificante preparado.");
   setFile(new File([result.blob],result.name,{type:result.blob.type}));
   const estimated=suggestedClaimCents(lines);
   setSuggested(estimated);
   if(estimated&&!form.amount)setForm(old=>({...old,amount:claimAmountInput(estimated),paid:old.status==="abonado"?claimAmountInput(estimated):old.paid}));
   setGenerated(true);setFileInputKey(v=>v+1);
  }catch(e){setError(e.message||"No se pudo preparar el justificante");}
  finally{setBusy(false);setProgress("");}
 }
 async function save(e){
  e.preventDefault();if(busy)return;
  setError("");
  const message=validateClaimForm(form,file,editing);
  if(message){setError(message);return;}
  setBusy(true);setProgress("Guardando abono…");
  try{
   const claim={id:form.id,promotionId:form.promotionId||null,concept:form.concept,
    laboratoryKey:form.laboratoryKey,from:form.from,to:form.to,amountCents:claimAmountCents(form.amount),
    paidCents:form.status==="abonado"?claimAmountCents(form.amount):claimAmountCents(form.paid),
    status:form.status,notes:form.notes,sentOn:form.sentOn,...(editing?{revision:form.revision}:{})};
   const result=await savePromotionClaim(clientSlug,claim,file,editing);
   setRows(old=>[result.item,...old.filter(r=>r.id!==result.item.id)]);
   setForm(null);resetFile();setListError("");setReload(v=>v+1);setNotice(editing?"Abono actualizado.":"Abono manual creado.");
  }catch(e){setError(e.message||"No se pudo guardar el abono");}
  finally{setBusy(false);setProgress("");}
 }
 async function download(row){
  setNotice("");setError("");
  try{
   const blob=await downloadPromotionClaim(clientSlug,row.id),url=URL.createObjectURL(blob);
   const a=document.createElement("a");a.href=url;a.download=row.fileName;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){setNotice(e.message||"No se pudo descargar el justificante");}
 }
 const columns=[
  {key:"concept",label:"Concepto / promoción",value:r=>r.concept,render:r=><strong>{r.concept}</strong>},
  {key:"laboratory",label:"Laboratorio",filterMode:"multi",value:r=>r.laboratory||"",render:r=>r.laboratory||"—"},
  {key:"origin",label:"Origen",filterMode:"multi",value:r=>r.promotionId?"Promoción":"Manual"},
  {key:"period",label:"Período",value:r=>r.from||"",render:r=>r.from||r.to?dateLabel(r.from)+" – "+dateLabel(r.to):"—"},
  {key:"amount",label:"Importe",value:r=>r.amountCents==null?null:r.amountCents/100,render:r=>r.amountCents==null?"—":claimMoney(r.amountCents)},
  {key:"paid",label:"Abonado",value:r=>r.paidCents/100,render:r=>claimMoney(r.paidCents)},
  {key:"pending",label:"Pendiente",value:r=>outstandingCents(r)==null?null:outstandingCents(r)/100,render:r=><strong>{outstandingCents(r)==null?"—":claimMoney(outstandingCents(r))}</strong>},
  {key:"status",label:"Estado",filterMode:"multi",value:r=>CLAIM_STATE_LABELS[r.status],render:r=><span className={"fm-claim-state fm-claim-"+r.status}>{CLAIM_STATE_LABELS[r.status]}</span>},
  {key:"sentOn",label:"Enviado",value:r=>r.sentOn||"",render:r=>dateLabel(r.sentOn)},
  {key:"file",label:"Justificante",value:r=>r.fileName||"",render:r=>!r.fileName?"—":canExport?
   <button type="button" className="btn btn-secondary btn-sm fm-claim-download" onClick={e=>{e.stopPropagation();void download(r)}} title={r.fileName}><Download size={15}/> Descargar</button>:<FileText size={17} aria-label="Adjunto disponible"/>},
  {key:"date",label:"Actualizado",value:r=>r.updatedAt,render:r=>dateLabel(r.updatedAt)},
  ...(canEdit?[{key:"edit",label:"",value:()=>"",sortable:false,searchable:false,
   render:r=><button type="button" className="btn btn-secondary btn-sm" onClick={e=>{e.stopPropagation();beginEdit(r);}}>Editar</button>}]:[])
 ];
 if(form){
  const labOptions=[...labs,...(form.laboratoryKey&&!labs.some(l=>l.key===form.laboratoryKey)?
   [{key:form.laboratoryKey,name:form.laboratory||form.laboratoryKey}]:[])];
  const pending=outstandingCents({amountCents:claimAmountCents(form.amount),paidCents:claimAmountCents(form.paid)||0,status:form.status});
  return <div className="fm-claims">
   <ReportPageHeader title={editing?"Editar abono":"Nuevo abono manual"} actions={
    <button className="btn btn-secondary" type="button" onClick={close} disabled={busy}><ArrowLeft size={17}/> Volver al listado</button>}/>
   <form className="card fm-claim-form" onSubmit={save}>
    <fieldset disabled={busy}>
     <div className="fm-claim-fields">
      <label className="field fm-claim-wide"><span className="field-label">Concepto</span><input value={form.concept} required maxLength={250} readOnly={form.origin==="promotion"} onChange={e=>update("concept",e.target.value)} placeholder="Promoción externa, condición comercial…"/></label>
      <div className="field fm-claim-wide"><span className="field-label">Laboratorio</span>
       <LaboratoryPicker laboratories={labOptions} selected={form.laboratoryKey} loading={labLoading}
        showAllOnFocus ariaLabel="Laboratorio de la reclamación" onSelect={key=>setForm(old=>({...old,laboratoryKey:key,laboratory:labOptions.find(l=>l.key===key)?.name||""}))}/>
       {!form.laboratoryKey&&form.laboratory&&<small>{form.laboratory} · Nombre guardado en la promoción.</small>}
       {labError&&<span role="alert">{labError} <button type="button" className="btn btn-secondary btn-sm" onClick={()=>setLabReload(v=>v+1)}>Reintentar</button></span>}
      </div>
      <div className="field fm-claim-wide fm-claim-document">
       <span className="field-label">Justificante enviado al laboratorio</span>
       <input key={fileInputKey} type="file" accept={CLAIM_FILE_ACCEPT} aria-label="Adjuntar justificante" onChange={e=>attach(e.target.files?.[0])}/>
       {(file||form.fileName)&&<small><FileText size={14}/> {file?.name||form.fileName}{generated?" · Excel generado":""}
        {!file&&canExport&&<button type="button" className="btn btn-secondary btn-sm" onClick={()=>download(form)}>Descargar</button>}</small>}
       <small>Adjunta el archivo cuando lo envíes. Máximo 15 MB.</small>
      </div>
      <label className="field"><span className="field-label">Importe a reclamar (€)</span><input inputMode="decimal" value={form.amount} onChange={e=>update("amount",e.target.value)} placeholder="Por determinar"/></label>
      <label className="field"><span className="field-label">Estado</span><select aria-label="Estado" value={form.status} onChange={e=>update("status",e.target.value)}>
       {Object.entries(CLAIM_STATE_LABELS).filter(([id])=>id!=="pendiente"||!form.originalSentOn||form.status===id).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
      {form.status==="parcial"&&<label className="field"><span className="field-label">Importe abonado (€)</span><input inputMode="decimal" value={form.paid} onChange={e=>update("paid",e.target.value)}/></label>}
      <div className="field fm-claim-pending"><span className="field-label">Importe pendiente</span><strong>{pending==null?"—":claimMoney(pending)}</strong></div>
      <label className="field"><span className="field-label">Fecha de envío al laboratorio</span><input type="date" value={form.sentOn} onChange={e=>update("sentOn",e.target.value)} disabled={form.status==="pendiente"&&Boolean(form.originalSentOn)}/></label>
      <label className="field fm-claim-wide"><span className="field-label">Observaciones (opcional)</span><textarea rows={2} value={form.notes} maxLength={1000} onChange={e=>update("notes",e.target.value)}/></label>
     </div>
     <details className="fm-claim-details">
      <summary>Más información</summary>
      <div className="fm-claim-fields">
       <label className="field"><span className="field-label">Período desde</span><input type="date" value={form.from} onChange={e=>update("from",e.target.value)}/></label>
       <label className="field"><span className="field-label">Período hasta</span><input type="date" value={form.to} onChange={e=>update("to",e.target.value)}/></label>
       {currentPromotion&&canExport&&<div className="field fm-claim-wide"><button type="button" className="btn btn-secondary fm-claim-generate" disabled={!form.from||!form.to||form.from>form.to} onClick={generate}><FileText size={16}/> Generar Excel con promociones aplicadas</button>
        {suggested!==null&&<small>Descuento teórico: {claimMoney(suggested)}. Confirma el importe acordado.</small>}</div>}
       {!!form.payments?.length&&<div className="field fm-claim-wide"><strong>Historial de abonos</strong>
        {form.payments.map((p,i)=><div className="fm-claim-payment-row" key={i}>{dateLabel(p.date)} · {CLAIM_METHOD_LABELS[p.method]} · {claimMoney(p.amountCents)}</div>)}
        <small>Importe con desglose histórico: {claimMoney(paymentCents(form.payments))}</small></div>}
      </div>
     </details>
    </fieldset>
    {error&&<p role="alert" className="fm-claim-error">{error}</p>}
    {progress&&<p role="status">{progress}</p>}
    <div className="fm-claim-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>Cancelar</button>
     <button type="submit" className="btn btn-primary" disabled={busy}>{busy?"Procesando…":"Guardar abono"}</button></div>
   </form>
  </div>;
 }
 return <div className="fm-claims">
  <ReportPageHeader title="Seguimiento de abonos" onRefresh={()=>setReload(v=>v+1)} refreshing={loading}
   actions={canCreate&&<button className="btn btn-primary" type="button" onClick={start}><Plus size={17}/> Nuevo abono manual</button>}/>
  {notice&&<p role="status" className="fm-claim-notice">{notice}</p>}
  {listError?<section className="card fm-claim-error" role="alert">{listError} <button type="button" className="btn btn-secondary" onClick={()=>setReload(v=>v+1)}><RefreshCw size={16}/> Reintentar</button></section>:<>
   <div className="fm-claim-totals">
    {[["Importe reclamado",totals.claimed],["Total abonado",totals.paid],["Pendiente de abonar",totals.pending]].map(([label,amount])=><div className="card" key={label}><span>{label}</span><strong>{loading?"—":claimMoney(amount)}</strong></div>)}
   </div>
   {!loading&&unknown>0&&<p className="fm-claim-hint">{unknown} {unknown===1?"abono pendiente de determinar el importe":"abonos pendientes de determinar el importe"}. No se incluyen en el total.</p>}
   <section className="card list-card"><ListTable rows={rows} rowKey={r=>r.id} label="abonos" columns={columns} loading={loading} showExport={canExport}
     onRowClick={canEdit?beginEdit:undefined} defaultSort={{key:"date",direction:"desc"}} emptyText="No hay abonos registrados."/></section>
  </>}
 </div>;
}
