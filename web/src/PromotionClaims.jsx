import React,{useEffect,useMemo,useRef,useState} from "react";
import {ArrowLeft,Download,FileText,Plus,RefreshCw} from "lucide-react";
import ListTable from "./ListTable.jsx";
import {ReportPageHeader} from "./ReportControls.jsx";
import LaboratoryPicker from "./LaboratoryPicker.jsx";
import {loadPromotionClaims,savePromotionClaim,downloadPromotionClaim,loadPromotionLaboratories,loadTicketLines} from "./farmaciasApi.js";
import {matchPromotionLaboratory,promotionLaboratoryName} from "./promotionLaboratories.js";
import {promotionReportingEnd} from "./promotionLifecycle.js";
import {preparePromotionLabExport} from "./laboratoryExport.js";
import {buildLabSalesExcel} from "./exportaciones.js";
import {CLAIM_STATE_LABELS,CLAIM_FILE_ACCEPT,claimAmountCents,claimAmountInput,claimMoney,claimTotals,outstandingCents,validateClaimForm,suggestedClaimCents,claimTrackingRows,CLAIM_METHOD_LABELS,paymentCents} from "./promotionClaimsModel.js";
import "./PromotionClaims.css";

const empty=origin=>({id:crypto.randomUUID(),origin,promotionId:"",concept:"",laboratoryKey:"",
 laboratory:"",from:"",to:"",amount:"",paid:"0.00",status:"pendiente",notes:"",sentOn:"",payments:[],savedPaymentCount:0,legacyPaidCents:0,legacySent:false});
const day=value=>value?String(value).slice(0,10):"";
const dateLabel=value=>value?day(value).split("-").reverse().join("/"):"—";

export default function PromotionClaims({clientSlug,promotions=[],promotionsReady=false,promotionError=false,
 refreshPromotions,pharmacies=[],warehouses=[],timeZone,initialPromotionId="",canCreate=false,canEdit=false,canExport=false}){
 const [rows,setRows]=useState([]),[loading,setLoading]=useState(true),[listError,setListError]=useState("");
 const [labs,setLabs]=useState([]),[labLoading,setLabLoading]=useState(true),[labError,setLabError]=useState("");
 const [reload,setReload]=useState(0),[labReload,setLabReload]=useState(0);
 const [form,setForm]=useState(null),[file,setFile]=useState(null),[generated,setGenerated]=useState(false);
 const [suggested,setSuggested]=useState(null);
 const [fileInputKey,setFileInputKey]=useState(0),[busy,setBusy]=useState(false),[progress,setProgress]=useState("");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const initialHandled=useRef(false);
 const [payment,setPayment]=useState({date:"",method:"cuenta",amount:""});
 const available=useMemo(()=>promotions.filter(p=>["Activa","Finalizada"].includes(p.status)&&p.managerCanEdit!==false)
  .sort((a,b)=>a.name.localeCompare(b.name,"es")),[promotions]);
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
 function selectPromotion(previous,p){
  if(!p)return {...empty("promotion"),id:previous.id};
  const match=matchPromotionLaboratory(p,labs);
  return {...previous,promotionId:String(p.id),concept:p.name,
   laboratoryKey:match?.key||"",laboratory:match?.name||promotionLaboratoryName(p),
   from:day(p.start),to:day(promotionReportingEnd(p,new Date(),timeZone)),amount:"",paid:"0.00",status:"pendiente",sentOn:"",payments:[],savedPaymentCount:0,legacyPaidCents:0};
 }
 useEffect(()=>{
  if(!canCreate||!initialPromotionId||initialHandled.current||!promotionsReady||loading||listError)return;
  initialHandled.current=true;
  const p=available.find(p=>String(p.id)===initialPromotionId);
  const existing=rows.find(r=>r.promotionId===initialPromotionId);
  if(existing){if(canEdit)beginEdit(existing);else setNotice("La promoción ya tiene seguimiento.");}
  else if(p)setForm(selectPromotion(empty("promotion"),p));
  else setNotice("La promoción seleccionada no está disponible para reclamar.");
 },[initialPromotionId,promotionsReady,canCreate,canEdit,available,loading,listError,rows]);
 // Si el maestro tarda más que la promoción, vincular el nombre histórico
 // únicamente cuando haya una coincidencia inequívoca.
 useEffect(()=>{
  if(!form||form.revision||form.origin!=="promotion"||form.laboratoryKey||!labs.length)return;
  const promo=available.find(p=>String(p.id)===form.promotionId);
  const match=promo&&matchPromotionLaboratory(promo,labs);
  if(match)setForm(old=>old&&old.promotionId===String(promo.id)&&!old.laboratoryKey?
   {...old,laboratoryKey:match.key,laboratory:match.name}:old);
 },[labs,available,form?.promotionId,form?.laboratoryKey,form?.revision]);
 const editing=Boolean(form?.revision);
 const currentPromotion=form?.origin==="promotion"?available.find(p=>String(p.id)===form.promotionId):null;
 const totals=claimTotals(rows);
 const trackingRows=claimTrackingRows(rows,promotions);
 const unclaimed=available.filter(p=>!rows.some(r=>r.promotionId===String(p.id)));
 function resetFile(){setFile(null);setGenerated(false);setSuggested(null);setFileInputKey(v=>v+1);}
 function start(origin,promo=null){setError("");setNotice("");resetFile();setPayment({date:"",method:"cuenta",amount:""});setForm(promo?selectPromotion(empty(origin),promo):empty(origin));}
 function beginEdit(row){
  setError("");setNotice("");resetFile();
  setPayment({date:"",method:"cuenta",amount:""});
  const payments=row.payments||[];
  setForm({...row,origin:row.promotionId?"promotion":"manual",promotionId:row.promotionId||"",
   from:row.from||"",to:row.to||"",amount:claimAmountInput(row.amountCents),paid:claimAmountInput(row.paidCents),
   sentOn:row.sentOn||"",payments,savedPaymentCount:payments.length,
   legacyPaidCents:row.paidCents-paymentCents(payments),legacySent:row.status==="reclamado"&&!row.sentOn});
 }
 function close(){if(busy)return;setForm(null);resetFile();setError("");}
 function update(key,value){
  if((key==="from"||key==="to")&&generated)resetFile();
  setForm(old=>{
   const next={...old,[key]:value};
   if((key==="from"||key==="to")&&generated&&suggested===claimAmountCents(old.amount)&&!claimAmountCents(old.paid)){next.amount="";next.paid="0.00";next.status="pendiente";}
   if(key==="sentOn"&&value&&next.status==="pendiente")next.status="reclamado";
   if(key==="amount"&&claimAmountCents(next.paid)>0)next.status=claimAmountCents(next.amount)===claimAmountCents(next.paid)?"abonado":"parcial";
   return next;
  });
 }
 function addPayment(){
  const amount=claimAmountCents(payment.amount),claimed=claimAmountCents(form.amount),paid=claimAmountCents(form.paid)||0;
  if(!form.sentOn||!payment.date||payment.date<form.sentOn||!amount||!claimed||paid+amount>claimed||form.payments.length>=40){
   setError("Indica fecha de envío, fecha del abono e importe válido que no supere el pendiente (máximo 40 abonos).");return;
  }
  setError("");
  setForm(old=>({...old,payments:[...old.payments,{date:payment.date,method:payment.method,amountCents:amount}],
   paid:claimAmountInput(paid+amount),status:paid+amount===claimed?"abonado":"parcial"}));
  setPayment({date:"",method:"cuenta",amount:""});
 }
 function removePayment(index){
  setForm(old=>{
   if(index<old.savedPaymentCount)return old;
   const payments=old.payments.filter((_,i)=>i!==index),paid=old.legacyPaidCents+paymentCents(payments);
   return {...old,payments,paid:claimAmountInput(paid),status:paid===0?(old.sentOn?"reclamado":"pendiente"):
    paid===claimAmountCents(old.amount)?"abonado":"parcial"};
  });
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
   if(result.blob.size>15*1024*1024)throw Error("El Excel supera 15 MB. Reduce el período o adjunta un justificante preparado.");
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
  if(payment.date||payment.amount){setError("Pulsa Añadir abono para incorporar el pago antes de guardar.");return;}
  const message=validateClaimForm(form,file,editing);
  if(message){setError(message);return;}
  setBusy(true);setProgress("Guardando reclamación y justificante…");
  try{
   const claim={id:form.id,promotionId:form.origin==="promotion"?form.promotionId:null,
    concept:form.concept,laboratoryKey:form.laboratoryKey,from:form.from,to:form.to,
    amountCents:claimAmountCents(form.amount),paidCents:claimAmountCents(form.paid),
    status:form.status,notes:form.notes,sentOn:form.sentOn,payments:form.payments,...(editing?{revision:form.revision}:{})};
   const result=await savePromotionClaim(clientSlug,claim,file,editing);
   setRows(old=>[result.item,...old.filter(r=>r.id!==result.item.id)]);
   setForm(null);resetFile();setListError("");setReload(v=>v+1);setNotice(editing?"Abono actualizado.":"Reclamación registrada.");
  }catch(e){setError(e.message||"No se pudo guardar la reclamación");}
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
  {key:"laboratory",label:"Laboratorio",filterMode:"multi",value:r=>r.laboratory},
  {key:"origin",label:"Origen",filterMode:"multi",value:r=>r.promotionId?"Promoción":"Manual"},
  {key:"period",label:"Período",value:r=>r.from||"",render:r=>r.from||r.to?dateLabel(r.from)+" – "+dateLabel(r.to):"—"},
  {key:"amount",label:"Importe reclamado",value:r=>r.automatic?null:r.amountCents/100,render:r=>r.automatic?"—":claimMoney(r.amountCents)},
  {key:"paid",label:"Importe abonado",value:r=>r.paidCents/100,render:r=>claimMoney(r.paidCents)},
  {key:"pending",label:"Pendiente",value:r=>r.automatic?null:outstandingCents(r)/100,render:r=><strong>{r.automatic?"—":claimMoney(outstandingCents(r))}</strong>},
  {key:"status",label:"Estado",filterMode:"multi",value:r=>CLAIM_STATE_LABELS[r.status],render:r=><span className={"fm-claim-state fm-claim-"+r.status}>{CLAIM_STATE_LABELS[r.status]}</span>},
  {key:"sentOn",label:"Fecha de envío",value:r=>r.sentOn||"",render:r=>dateLabel(r.sentOn)},
  {key:"paymentDates",label:"Fechas de abono",value:r=>(r.payments||[]).map(p=>p.date).sort().join(", "),render:r=>(r.payments||[]).map(p=>dateLabel(p.date)).join(", ")||"—"},
  {key:"methods",label:"Modalidad de abono",value:r=>[...new Set((r.payments||[]).map(p=>CLAIM_METHOD_LABELS[p.method]))].join(", ")},
  {key:"date",label:"Actualizado",value:r=>r.updatedAt,render:r=>dateLabel(r.updatedAt)},
  {key:"file",label:"Justificante",value:r=>r.fileName||"",render:r=>!r.fileName?"—":canExport?
   <button type="button" className="btn btn-secondary btn-sm fm-claim-download" onClick={e=>{e.stopPropagation();void download(r)}} title={r.fileName}><Download size={15}/> Descargar</button>:<FileText size={17} aria-label="Adjunto disponible"/>},
  ...(canEdit||canCreate?[{key:"edit",label:"",value:()=>"",sortable:false,searchable:false,
   render:r=>r.automatic?(canCreate&&r.canRegister?
    <button type="button" className="btn btn-secondary btn-sm" onClick={()=>start("promotion",available.find(p=>String(p.id)===r.promotionId))}>Registrar envío</button>:<small>Sin publicar o sin permiso</small>):
    canEdit?<button type="button" className="btn btn-secondary btn-sm" onClick={()=>beginEdit(r)}>Editar</button>:null}]:[])
 ];
 if(form){
  const labOptions=[...labs,...(form.laboratoryKey&&!labs.some(l=>l.key===form.laboratoryKey)?
   [{key:form.laboratoryKey,name:form.laboratory||form.laboratoryKey}]:[])];
  return <div className="fm-claims">
   <ReportPageHeader title={editing?"Editar reclamación":"Nueva reclamación de abono"} actions={
    <button className="btn btn-secondary" type="button" onClick={close} disabled={busy}><ArrowLeft size={17}/> Volver al listado</button>}/>
   <form className="card fm-claim-form" onSubmit={save}>
    <fieldset disabled={busy}>
     {!editing&&<div className="fm-claim-origin">
      <label><input type="radio" name="origin" checked={form.origin==="manual"} onChange={()=>start("manual")}/> Manual</label>
      <label><input type="radio" name="origin" checked={form.origin==="promotion"} onChange={()=>start("promotion")}/> Desde una promoción</label>
     </div>}
     <div className="fm-claim-fields">
      {form.origin==="promotion"&&!editing?<label className="field fm-claim-wide"><span className="field-label">Promoción</span>
       <select aria-label="Promoción" required value={form.promotionId} disabled={!promotionsReady} onChange={e=>{
        const promo=available.find(p=>String(p.id)===e.target.value);resetFile();
        setForm(old=>selectPromotion(old,promo));
       }}><option value="">{promotionsReady?"Selecciona una promoción":"Cargando promociones…"}</option>
        {unclaimed.map(p=><option key={p.id} value={p.id}>{p.name} · {promotionLaboratoryName(p)||"Sin laboratorio"}</option>)}</select>
       {promotionError&&<span role="alert">No se pudo cargar el catálogo. <button className="btn btn-secondary btn-sm" type="button" onClick={refreshPromotions}>Reintentar</button></span>}
       {promotionsReady&&!unclaimed.length&&<small>No hay promociones publicadas disponibles.</small>}
      </label>:<label className="field fm-claim-wide"><span className="field-label">Concepto</span><input value={form.concept} required maxLength={250} readOnly={form.origin==="promotion"} onChange={e=>update("concept",e.target.value)} placeholder="Promoción externa, condición comercial…"/></label>}
      {!editing&&form.promotionId&&rows.some(r=>r.promotionId===form.promotionId&&r.status!=="rechazado"&&
       (!form.from||!r.to||form.from<=r.to)&&(!form.to||!r.from||form.to>=r.from))&&
       <p className="fm-claim-hint fm-claim-wide" role="note">Ya existe una reclamación de esta promoción en un período coincidente. Comprueba que no se trate del mismo abono.</p>}
      <div className="field fm-claim-wide"><span className="field-label">Laboratorio</span>
       <LaboratoryPicker laboratories={labOptions} selected={form.laboratoryKey} loading={labLoading}
        showAllOnFocus ariaLabel="Laboratorio de la reclamación" onSelect={key=>setForm(old=>({...old,laboratoryKey:key,laboratory:labOptions.find(l=>l.key===key)?.name||""}))}/>
       {labError&&<span role="alert">{labError} <button type="button" className="btn btn-secondary btn-sm" onClick={()=>setLabReload(v=>v+1)}>Reintentar</button></span>}
       {!form.laboratoryKey&&form.laboratory&&<small>Laboratorio de la promoción: {form.laboratory}. Selecciona su equivalente en el maestro.</small>}
      </div>
      <label className="field"><span className="field-label">Período desde</span><input type="date" value={form.from} onChange={e=>update("from",e.target.value)}/></label>
      <label className="field"><span className="field-label">Período hasta</span><input type="date" value={form.to} onChange={e=>update("to",e.target.value)}/></label>
      <label className="field"><span className="field-label">Importe a reclamar (€)</span><input required inputMode="decimal" value={form.amount} onChange={e=>update("amount",e.target.value)} placeholder="0,00"/></label>
      <label className="field"><span className="field-label">Fecha de envío al laboratorio</span><input type="date" value={form.sentOn} onChange={e=>update("sentOn",e.target.value)}/></label>
      <label className="field"><span className="field-label">Estado</span><select aria-label="Estado" value={form.status} disabled={claimAmountCents(form.paid)>0} onChange={e=>update("status",e.target.value)}>{Object.entries(CLAIM_STATE_LABELS).filter(([id])=>!["parcial","abonado"].includes(id)||id===form.status).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
      <label className="field"><span className="field-label">Importe abonado (€)</span><input inputMode="decimal" value={form.paid} readOnly/></label>
      <div className="fm-claim-wide field">
       <strong>Historial de abonos</strong>
       {form.legacyPaidCents>0&&<small>Abonos anteriores sin desglose: {claimMoney(form.legacyPaidCents)}</small>}
       {form.payments.map((p,i)=><div key={i} className="fm-claim-payment-row">
        <span>{dateLabel(p.date)} · {CLAIM_METHOD_LABELS[p.method]} · <strong>{claimMoney(p.amountCents)}</strong></span>
        {i>=form.savedPaymentCount&&<button type="button" className="btn btn-secondary btn-sm" onClick={()=>removePayment(i)}>Quitar</button>}
       </div>)}
       <div className="fm-claim-fields">
        <label className="field"><span className="field-label">Fecha de abono</span><input type="date" value={payment.date} onChange={e=>setPayment(p=>({...p,date:e.target.value}))}/></label>
        <label className="field"><span className="field-label">Modalidad de abono</span><select value={payment.method} onChange={e=>setPayment(p=>({...p,method:e.target.value}))}>{Object.entries(CLAIM_METHOD_LABELS).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        <label className="field"><span className="field-label">Nuevo abono (€)</span><input inputMode="decimal" value={payment.amount} onChange={e=>setPayment(p=>({...p,amount:e.target.value}))}/></label>
        <button type="button" className="btn btn-secondary" onClick={addPayment}>Añadir abono</button>
       </div>
      </div>
      <div className="field fm-claim-pending"><span className="field-label">Importe pendiente</span><strong>{claimMoney(form.status==="rechazado"?0:Math.max(0,(claimAmountCents(form.amount)||0)-(claimAmountCents(form.paid)||0)))}</strong></div>
      {form.origin==="promotion"&&<p className="fm-claim-hint fm-claim-wide">{suggested!==null&&<>El Excel propone {claimMoney(suggested)} en descuentos teóricos. </>}Confirma o corrige el importe acordado con el laboratorio; el descuento no equivale necesariamente al abono.</p>}
      <label className="field fm-claim-wide"><span className="field-label">Observaciones</span><textarea rows={3} value={form.notes} maxLength={1000} onChange={e=>update("notes",e.target.value)}/></label>
      <div className="field fm-claim-wide">
       <span className="field-label">Justificante {editing?"(conservar o reemplazar)":"(obligatorio)"}</span>
       {currentPromotion&&canExport&&<button type="button" className="btn btn-secondary fm-claim-generate" disabled={!form.from||!form.to||form.from>form.to} onClick={generate}><FileText size={16}/> Generar Excel con promociones aplicadas</button>}
       <input key={fileInputKey} type="file" accept={CLAIM_FILE_ACCEPT} aria-label="Adjuntar justificante" onChange={e=>{if(e.target.files?.[0]){setFile(e.target.files[0]);setGenerated(false);setSuggested(null);}}}/>
       {(file||form.fileName)&&<small><FileText size={14}/> {file?.name||form.fileName}{generated?" · Excel generado":""}</small>}
       <small>PDF, Excel, CSV, ZIP, Word, imagen o texto. Máximo 15 MB.</small>
      </div>
     </div>
    </fieldset>
    {error&&<p role="alert" className="fm-claim-error">{error}</p>}
    {progress&&<p role="status">{progress}</p>}
    <div className="fm-claim-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>Cancelar</button>
     <button type="submit" className="btn btn-primary" disabled={busy}>{busy?"Procesando…":"Guardar reclamación"}</button></div>
   </form>
  </div>;
 }
 return <div className="fm-claims">
  <ReportPageHeader title="Seguimiento de abonos" onRefresh={()=>setReload(v=>v+1)} refreshing={loading}
   actions={canCreate&&<><button className="btn btn-secondary" type="button" onClick={()=>start("promotion")}><Plus size={17}/> Desde promoción</button>
    <button className="btn btn-primary" type="button" onClick={()=>start("manual")}><Plus size={17}/> Nueva reclamación manual</button></>}/>
  {promotionError&&<p role="alert">No se han podido cargar todas las promociones. <button className="btn btn-secondary btn-sm" type="button" onClick={refreshPromotions}>Reintentar</button></p>}
  {notice&&<p role="status" className="fm-claim-notice">{notice}</p>}
  {listError?<section className="card fm-claim-error" role="alert">{listError} <button type="button" className="btn btn-secondary" onClick={()=>setReload(v=>v+1)}><RefreshCw size={16}/> Reintentar</button></section>:<>
   <div className="fm-claim-totals">
    {[[ "Importe reclamado",totals.claimed],["Total abonado",totals.paid],["Pendiente de abonar",totals.pending]].map(([label,amount])=><div className="card" key={label}><span>{label}</span><strong>{loading?"—":claimMoney(amount)}</strong></div>)}
   </div>
   <section className="card list-card"><div className="section-heading"><h2>Promociones y reclamaciones</h2></div>
    <ListTable rows={trackingRows} rowKey={r=>r.id} label="abonos" columns={columns} loading={loading||!promotionsReady&&!promotionError} showExport={canExport}
     defaultSort={{key:"date",direction:"desc"}} emptyText="No hay reclamaciones de abono registradas."/>
   </section>
  </>}
 </div>;
}
