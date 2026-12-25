import {TableDownload} from "./ReportExport.jsx";
import {numberFormatES} from "./localeES.js";
import React,{useEffect,useMemo,useRef,useState} from "react";
import {Check,Plus,Search,Trash2} from "lucide-react";
import DetalleVentas from "./DetalleVentas.jsx";
import {LoadingStatus} from "./LoadingState.jsx";
import {parsePromotionCNs,selectablePromotionProducts,mergePromotionSelection,promotionProductName,promotionProductLabel,UNKNOWN_PRODUCT_NAME} from "./simuladorProductSelection.js";
import {simulatorPeriods,validSimulatorPeriod,simulatorTarget,simulatorStockTarget,first} from "./simuladorLogic.js";
import {requestPromotionBatches,loadResilientPromotionHistory} from "./promotionHistoryBatches.js";
import {objectiveDraftSelection} from "./promotionObjectiveFlow.js";
import {promotionObjectiveMonths,objectiveMonthDates,objectiveHistoryAnchor,historicPeriodAvailable,objectiveMonthSaveState} from "./promotionMonthlyObjectives.js";
import {hasSinglePharmacy} from "./pharmacyPresentation.js";
import {useSinglePharmacy} from "./PharmacyPresentationContext.jsx";
import "./ObjetivosPromociones.css";

const CN=value=>/^\d{6}$/.test(value||"");
const num=value=>numberFormatES({maximumFractionDigits:0}).format(Number(value)||0);
const madridToday=()=>new Intl.DateTimeFormat("sv-SE",{
 timeZone:"Europe/Madrid",year:"numeric",month:"2-digit",day:"2-digit"
}).format(new Date());
const monthAtMadrid=()=>{
 const today=madridToday();
 return {year:Number(today.slice(0,4)),month:Number(today.slice(5,7))-1};
};
async function post(clientSlug,path,body,signal){
 const response=await fetch(path,{method:"POST",credentials:"same-origin",signal,
  headers:{"Content-Type":"application/json","X-Farmetrica-Cliente":clientSlug},
  body:JSON.stringify(body)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw Object.assign(Error(data.error||"No se pudo completar la consulta"),
  {status:response.status,code:data.code});
 return data;
}
async function postHistory(clientSlug,body,signal){
 const controller=new AbortController();
 const cancel=()=>controller.abort(signal.reason);
 if(signal.aborted)cancel();else signal.addEventListener("abort",cancel,{once:true});
 let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;controller.abort();},115000);
 try{
  return await post(clientSlug,"/api/ventas/objetivos/historico",body,controller.signal);
 }catch(error){
  if(timedOut&&!signal.aborted)
   throw Object.assign(Error("La consulta ha tardado demasiado."),{status:504,code:"PROMOTION_QUERY_TIMEOUT"});
  throw error;
 }finally{
  clearTimeout(timer);signal.removeEventListener("abort",cancel);
 }
}
export default function ObjetivosPromociones({clientSlug,pharmacies=[],warehouses=[],canManage=false,onCreatePromotion,editingPromotion=null,objectiveMonth="",onObjectiveMonthChange,onSaveObjectives,onBack}){
 const singlePharmacy=useSinglePharmacy()||hasSinglePharmacy(pharmacies);
 const active=useMemo(()=>pharmacies.filter(f=>f.active!==false),[pharmacies]);
 const preset=useMemo(()=>objectiveDraftSelection(editingPromotion,active,objectiveMonth),[editingPromotion,active,objectiveMonth]);
 const isEditing=Boolean(editingPromotion?.id);
 // Sólo en la creación: los almacenes aportan ventas y stock informativos,
 // nunca objetivos ni nuevas farmacias participantes en la campaña.
 const creationWarehouses=useMemo(()=>isEditing?[]:warehouses.filter(w=>
  w.active!==false&&!pharmacies.some(f=>String(f.id)===String(w.id))),[isEditing,warehouses,pharmacies]);
 const [selectedPharmacies,setSelectedPharmacies]=useState(()=>preset.pharmacyIds);
 // En una farmacia única no hay selector: garantizar que el ámbito sigue
 // incluyendo esa farmacia aunque un borrador anterior guardase un listado vacío.
 useEffect(()=>{
  if(!singlePharmacy||!active.length)return;
  const id=String(active[0].id);
  setSelectedPharmacies(ids=>ids.length===1&&ids[0]===id?ids:[id]);
 },[singlePharmacy,active]);

 const initializedPharmacies=useRef(active.length>0);
 const [mode,setMode]=useState("search");
 const [search,setSearch]=useState("");
 const [bulk,setBulk]=useState("");
 const [searchNonce,setSearchNonce]=useState(0);
 const [searchPage,setSearchPage]=useState(0);
 const [hasMore,setHasMore]=useState(false);
 const [results,setResults]=useState([]);
 const [selected,setSelected]=useState(()=>preset.products);
 const [searchBusy,setSearchBusy]=useState(false);
 const [unavailableCount,setUnavailableCount]=useState(0);
 const [bulkBusy,setBulkBusy]=useState(false);
 const [bulkError,setBulkError]=useState("");
 const [searchError,setSearchError]=useState("");
 const [historyState,setHistoryState]=useState(null);
 const [historyNonce,setHistoryNonce]=useState(0);
 const historyResume=useRef(null);
 const [baseline,setBaseline]=useState(()=>preset.baseline);
 const [customFrom,setCustomFrom]=useState(()=>preset.customFrom||(()=>{const {year,month}=monthAtMadrid();return first(year,month);})());
 const [customTo,setCustomTo]=useState(()=>preset.customTo||madridToday());
 const [rateByPharmacy,setRateByPharmacy]=useState(()=>({...preset.rateByPharmacy}));
 const [manualTargets,setManualTargets]=useState(()=>({...preset.targets}));
 const [draftTouched,setDraftTouched]=useState(false);
 const initializedTargets=useRef(false);
 const [savingObjectives,setSavingObjectives]=useState(false);
 const [saveError,setSaveError]=useState("");
 const [savedMonth,setSavedMonth]=useState("");
 const savedNoticeRef=useRef(null);
 useEffect(()=>{
  if(savedMonth)savedNoticeRef.current?.scrollIntoView({behavior:"smooth",block:"start"});
 },[savedMonth]);
 const {codes,invalid}=useMemo(()=>parsePromotionCNs(bulk),[bulk]);
 const selectedCNs=useMemo(()=>selected.map(x=>x.cn),[selected]);
 const selectedKey=selectedCNs.join(",");
 const pharmacyKey=selectedPharmacies.join(",");
 const warehouseIds=creationWarehouses.map(w=>String(w.id));
 const historyIds=[...selectedPharmacies,...warehouseIds];
 const showEstablishmentColumn=!singlePharmacy||creationWarehouses.length>0;
 const today=useMemo(madridToday,[]);
 const periods=useMemo(()=>simulatorPeriods(objectiveHistoryAnchor(objectiveMonth,today),customFrom,customTo),[objectiveMonth,today,customFrom,customTo]);
 const availablePeriods=useMemo(()=>periods.filter(p=>historicPeriodAvailable(p,today)),[periods,today]);
 const months=useMemo(()=>promotionObjectiveMonths(editingPromotion),[editingPromotion]);
 const monthRange=objectiveMonthDates(editingPromotion,objectiveMonth);
 const currentMonthSaved=objectiveMonthSaveState(editingPromotion,objectiveMonth)==="saved";
 const monthLabel=month=>new Date(month+"-01T12:00:00Z").toLocaleDateString("es-ES",
  {month:"long",timeZone:"UTC"})+" "+month.slice(0,4);
 const selectedMonthName=objectiveMonth?monthLabel(objectiveMonth):"la campaña";
 const chosen=baseline==="stock"?{id:"stock",label:"Stock actual",from:null,to:null}:
  periods.find(p=>p.id===baseline)||periods[0];
 const validRange=validSimulatorPeriod(customFrom,customTo);

 useEffect(()=>{
  if(!initializedPharmacies.current&&active.length){
   initializedPharmacies.current=true;
   setSelectedPharmacies(active.map(f=>String(f.id)));
   return;
  }
  setSelectedPharmacies(ids=>ids.filter(id=>active.some(f=>String(f.id)===id)));
 },[active]);

 // Cada modo busca por su cuenta: nunca se aplican AND/OR implícitos
 // entre un texto y la lista de CN pegados.
 useEffect(()=>{
  const term=search.trim();
  if(mode!=="search"||!term){
   setResults([]);setHasMore(false);setSearchBusy(false);setSearchError("");setUnavailableCount(0);return;
  }
  if(term.length<2){setResults([]);setHasMore(false);setSearchBusy(false);setSearchError("");
   setUnavailableCount(0);return;}
  const controller=new AbortController();
  let timedOut=false;
  if(searchPage===0){setResults([]);setHasMore(false);setUnavailableCount(0);}
  setSearchBusy(true);setSearchError("");
  const deadline=setTimeout(()=>{timedOut=true;controller.abort();},10500);
  const timer=setTimeout(()=>{
   post(clientSlug,"/api/ventas/objetivos/buscar",{search:term,cns:[],page:searchPage},controller.signal)
    .then(data=>{
     if(controller.signal.aborted)return;
     const {products,unavailableCount:missing}=selectablePromotionProducts(data.products);
     setResults(previous=>searchPage===0?products:(()=>{
      const seen=new Set(previous.map(item=>item.cn));
      return [...previous,...products.filter(item=>!seen.has(item.cn))];
     })());
     setHasMore(Boolean(data.hasMore));setUnavailableCount(previous=>searchPage===0?missing:previous+missing);
     if(data.partial)setSearchError("Resultados parciales: prueba una búsqueda más específica.");
    })
    .catch(error=>{
     if(timedOut)setSearchError("La búsqueda ha tardado demasiado. Prueba con un nombre o CN más específico.");
     else if(!controller.signal.aborted){setSearchError(error.message);setResults([]);}
    })
    .finally(()=>{clearTimeout(deadline);if(!controller.signal.aborted||timedOut)setSearchBusy(false);});
  },420);
  return()=>{clearTimeout(timer);clearTimeout(deadline);controller.abort();};
 },[clientSlug,search,mode,searchNonce,searchPage]);

 // No mostrar cifras de la selección anterior mientras arranca una nueva
 // consulta, incluso en el render anterior a la limpieza del efecto.
 const historyScope=JSON.stringify([clientSlug,selectedKey,pharmacyKey,warehouseIds,availablePeriods,validRange]);
 const historyEnabled=Boolean(selectedCNs.length&&historyIds.length&&validRange&&availablePeriods.length);
 const history=historyState?.scope===historyScope?historyState.data:null;
 const initialStatus={loaded:0,failed:0,done:false,complete:false,error:""};
 const salesStatus=history?.salesStatus||initialStatus,stockStatus=history?.stockStatus||initialStatus;
 const historyBusy=historyEnabled&&!history?.done;
 const historical=history?.periods||{},stock=history?.stock||{};
 const stockPartialIds=history?.stockPartialPharmacyIds||[];
 const stockUnavailable=Boolean(history?.stockUnavailable);
 const historyError=history?.error||"";
 const hasHistoryFailures=Boolean(historyError||salesStatus.failed||stockStatus.failed);

 useEffect(()=>{
  if(!historyEnabled){historyResume.current=null;setHistoryState(null);return;}
  const controller=new AbortController();
  const prior=historyResume.current;
  const resume=prior?.scope===historyScope&&prior.nonce!==historyNonce?prior.value:undefined;
  const publish=data=>{
   if(controller.signal.aborted)return;
   setHistoryState({scope:historyScope,data});
   historyResume.current={scope:historyScope,nonce:historyNonce,value:data.resume};
  };
  // Dejar terminar la edición de fechas/selección antes de ocupar PostgreSQL.
  const timer=setTimeout(()=>{
   loadResilientPromotionHistory(selectedCNs,(batch,section,excludeCns)=>
    postHistory(clientSlug,{cns:batch,pharmacyIds:selectedPharmacies,warehouseIds,periods:availablePeriods,section,excludeCns},
     controller.signal),{
    pharmacyIds:historyIds,periodIds:availablePeriods.map(p=>p.id),
    signal:controller.signal,onProgress:publish,resume
   }).catch(error=>{
    if(!controller.signal.aborted){
     historyResume.current=null;
     setHistoryState(current=>({scope:historyScope,data:{...(current?.scope===historyScope?current.data:{}),
      done:true,error:error.message||"No se pudo completar la consulta"}}));
    }
   });
  },250);
  return()=>{clearTimeout(timer);controller.abort();};
 },[historyScope,historyEnabled,historyNonce]);

 // Recalcular objetivos cuando cambian productos, la referencia o las fechas
 // del período seleccionado. No sobrescribir una edición manual al recibir datos.
 useEffect(()=>{if(!initializedTargets.current){initializedTargets.current=true;return;}
   setManualTargets({});},[selectedKey,baseline,baseline==="custom"?customFrom:"",baseline==="custom"?customTo:""]);

 const query=useMemo(()=>selectedCNs.length&&selectedPharmacies.length&&validRange?
  {cns:[...selectedCNs],start:customFrom,end:customTo}:null,
  [selectedKey,pharmacyKey,customFrom,customTo,validRange]);
 const units=(id,periodId)=>Number(historical[periodId]?.[id]||0);
 const periodReady=p=>historicPeriodAvailable(p,today);
 const rate=id=>Number(rateByPharmacy[id]??5);
 const stockUnits=id=>Object.prototype.hasOwnProperty.call(stock,id)?Number(stock[id]):null;
 const stockPartial=id=>stockPartialIds.includes(String(id));
 const missingStockCount=selectedPharmacies.filter(id=>stockUnits(id)===null).length;
 const proposal=id=>baseline==="stock"?
  (stockStatus.complete&&!stockUnavailable&&stockUnits(id)!==null?
   simulatorStockTarget(stockUnits(id)):""):
   salesStatus.complete&&historicPeriodAvailable(chosen,today)?simulatorTarget(units(id,chosen.id),rate(id)):"";
 const target=id=>manualTargets[id]===undefined?proposal(id):manualTargets[id];
 const totals=periodId=>historyIds.reduce((n,id)=>n+units(id,periodId),0);
 const totalStock=()=>historyIds.reduce((n,id)=>n+(stockUnits(id)??0),0);
 const hasStock=historyIds.some(id=>stockUnits(id)!==null);
 const missingWarehouseStockCount=warehouseIds.filter(id=>stockUnits(id)===null).length;
 const totalTarget=()=>selectedPharmacies.reduce((n,id)=>n+(Number(target(id))||0),0);
 // Un lote pendiente o fallido no sirve para calcular objetivos automáticos.
 // Una vez consultados todos los lotes se conserva el stock registrado aun
 // si algún artículo no tiene ficha de stock, como en la operativa anterior.
 const referenceReady=baseline==="stock"?stockStatus.done:salesStatus.complete;
 const salesCell=value=>!salesStatus.loaded?"—":<>
  <strong>{num(value)}</strong>{!salesStatus.complete&&<small className="fm-objectives-partial">Parcial</small>}</>;
 const stockCell=(value,partial)=>value===null?"—":<>
  <strong>{num(value)}</strong>{partial&&<small className="fm-objectives-partial">Parcial</small>}</>;
 const validTargets=selectedPharmacies.length>0&&selectedPharmacies.every(id=>
  target(id)!==""&&Number.isSafeInteger(Number(target(id)))&&Number(target(id))>=0)&&
  (!isEditing||selectedPharmacies.some(id=>Number(target(id))>0));
 const canCreate=Boolean(canManage&&(!isEditing||!months.length||monthRange)&&selectedCNs.length&&selectedPharmacies.length&&
  validTargets&&validRange&&referenceReady&&!savingObjectives&&!historyError);
 const chosenPharmacies=active.filter(f=>selectedPharmacies.includes(String(f.id)));
 function append(items){setDraftTouched(true);setSelected(current=>mergePromotionSelection(current,items));}
 async function addPastedCNs(){
  if(bulkBusy||!codes.length||invalid.length||codes.length>1000)return;
  const requested=[...codes];
  setBulkError("");setBulkBusy(true);
  // Mantener la lista intacta mientras se consulta Farmatic: no insertar
  // códigos provisionales que aparezcan como "Nombre no disponible".
  try{
   const responses=await requestPromotionBatches(requested,batch=>
    post(clientSlug,"/api/ventas/objetivos/buscar",{search:"",cns:batch}));
   const byCode=new Map(responses.flatMap(data=>data.products||[])
    .filter(item=>CN(item.cn)&&requested.includes(item.cn)&&
     String(item.description||"").trim()&&
     ![UNKNOWN_PRODUCT_NAME,"Artículo sin nombre","CN introducido"]
      .includes(String(item.description).trim()))
    .map(item=>[item.cn,item]));
   const resolved=requested.map(cn=>byCode.get(cn)).filter(Boolean);
   if(resolved.length)append(resolved);
   const missing=requested.filter(cn=>!byCode.has(cn));
   if(missing.length){
    // Conservar solo los códigos no localizados para facilitar el reintento.
    setBulk(missing.join("\n"));
    setBulkError("No se ha encontrado una ficha con nombre para "+
     (missing.length===1?"el CN ":"los "+missing.length+" CN: ")+
     missing.slice(0,12).join(", ")+(missing.length>12?"…":"")+
     ". Comprueba la importación de artículos de Farmatic.");
   }else setBulk("");
  }catch(error){
   // No alterar ni la selección ni los códigos pegados si la consulta falla.
   setBulkError("No se han podido recuperar los nombres de Farmatic: "+error.message+
    ". Los códigos siguen en el cuadro para reintentarlo.");
  }finally{setBulkBusy(false);}
 }
 async function create(){
  if(!canCreate)return;
  const payload={
   cns:[...selectedCNs],
   cnDescriptions:Object.fromEntries(selected.map(x=>[x.cn,x.description])),
   targets:Object.fromEntries(selectedPharmacies.map(id=>[id,Number(target(id))])),
   objectiveBaseline:chosen.id,
   objectiveBaselineRange:baseline==="stock"?null:{from:chosen.from,to:chosen.to},
   objectiveRates:Object.fromEntries(selectedPharmacies.map(id=>[id,baseline==="stock"?0:rate(id)])),
    objectiveMonth:objectiveMonth||""
  };
  setSaveError("");setSavedMonth("");setSavingObjectives(true);
  try{
   if(isEditing){
    if(!onSaveObjectives)throw Error("No está disponible el guardado de objetivos");
    await onSaveObjectives(payload);
    // Permanecer en el mes que se acaba de confirmar en el servidor.
    setDraftTouched(false);
    setSavedMonth(payload.objectiveMonth);
   }else await onCreatePromotion?.(payload);
  }catch(error){setSaveError(error.message||"No se pudieron guardar los objetivos");}
  finally{setSavingObjectives(false);}
 }
 return <div className="fm-objectives">
  <div className="fm-objectives-intro">
   <div><h1>{isEditing?"Asignar objetivos":"Simulador de ventas y objetivos"}</h1>
    <p>{isEditing?"Trabajando sobre "+editingPromotion.name+". Se conservarán la promoción, sus productos y los objetivos de los demás meses.":"Consulta ventas y stock, prueba objetivos sin crear ninguna promoción y, si te interesa, conviértelos en una campaña."}</p></div>
   {isEditing&&<button type="button" className="btn btn-secondary" disabled={savingObjectives}
    onClick={()=>{
     if(draftTouched&&!window.confirm("Tienes cambios sin guardar en "+selectedMonthName+". ¿Volver a promociones y descartarlos?"))return;
     onBack?.();
    }}>Volver a promociones</button>}
  </div>
  {isEditing&&savedMonth===objectiveMonth&&!draftTouched&&
   <div className="fm-objectives-save-success" ref={savedNoticeRef} role="status" aria-live="polite">
    <Check size={19} aria-hidden="true"/>
    <div><strong>Objetivos de {selectedMonthName} guardados correctamente.</strong>
     <p>Ya están guardados en esta promoción. Puedes seleccionar otro mes para asignarle sus objetivos o volver al listado de promociones.</p>
    </div>
   </div>}
   {months.length>0&&<section className="card fm-objectives-card fm-objectives-months">
    <h2>Mes del objetivo</h2>
    <div className="fm-objective-month-options" role="group" aria-label="Elegir mes de objetivos">
     {months.map(month=>{
      const state=objectiveMonthSaveState(editingPromotion,month);
      const stored=state==="saved";
      const pending=month===objectiveMonth&&draftTouched;
      return <button key={month} type="button" disabled={savingObjectives}
       className={"btn fm-objective-month-option"+(objectiveMonth===month?" active":"")+
        (pending?" is-pending":stored?" is-saved":" is-empty")}
       aria-pressed={objectiveMonth===month}
       aria-label={monthLabel(month)+": "+(pending?"Cambios sin guardar":stored?"Objetivos guardados":"Sin objetivos asignados")}
       onClick={()=>{if(month!==objectiveMonth){
        if(draftTouched&&!window.confirm("Tienes cambios sin guardar en "+selectedMonthName+". ¿Cambiar de mes y descartarlos?"))return;
        onObjectiveMonthChange?.(month);
       }}}>
       <span className="fm-objective-month-title">{monthLabel(month)}</span>
       <span className="fm-objective-month-state">
        {pending?"Cambios sin guardar":stored?<><Check size={13}/> Guardado</>:"Sin objetivos"}
       </span>
      </button>;
     })}
    </div>
   </section>}
   <section className="card fm-objectives-card">
    <h2>1. Seleccionar productos</h2>
   <div className="fm-objectives-methods" role="tablist" aria-label="Forma de seleccionar productos">
    <button type="button" role="tab" id="simulator-search-tab" aria-controls="simulator-search-panel"
     aria-selected={mode==="search"} className={mode==="search"?"active":""} onClick={()=>setMode("search")}>
     <Search size={15}/> Buscar artículos</button>
    <button type="button" role="tab" id="simulator-paste-tab" aria-controls="simulator-paste-panel"
     aria-selected={mode==="paste"} className={mode==="paste"?"active":""} onClick={()=>setMode("paste")}>
     <Plus size={15}/> Pegar lista de CN</button>
   </div>
   {mode==="search"?<div id="simulator-search-panel" role="tabpanel" aria-labelledby="simulator-search-tab">
    <div className="fm-objectives-search">
     <label>Buscar por artículo, proveedor o CN
      <input type="search" placeholder="Artículo, laboratorio, proveedor o CN (palabras en cualquier orden)…" value={search}
       onChange={e=>{setSearch(e.target.value);setSearchPage(0);}}
       onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();setSearchNonce(n=>n+1);}}}/></label>
     <button className="btn btn-secondary" type="button" disabled={searchBusy||search.trim().length<2}
      onClick={()=>{setSearchPage(0);setSearchNonce(n=>n+1);}}><Search size={16}/>{searchBusy?"Buscando…":"Buscar"}</button>
    </div>
    {searchBusy&&<div className="fm-objectives-search-loading"><LoadingStatus label="Buscando artículos con CN…"/></div>}
    {searchError&&<p role="alert" className="fm-objectives-warning">{searchError}</p>}
    {results.length>0&&<div className="fm-objectives-results">
     <div className="fm-objectives-section-title"><strong>Artículos identificados ({results.length} mostrados)</strong>
      <button className="btn btn-secondary btn-sm" type="button" onClick={()=>append(results)}>
       <Check size={14}/> Seleccionar mostrados</button></div>
     <div className="fm-objectives-result-scroll">
      {results.map(item=><label key={item.cn}
       className={"fm-objectives-product"+(selected.some(x=>x.cn===item.cn)?" is-selected":"")}>
       <input type="checkbox" checked={selected.some(x=>x.cn===item.cn)}
        onChange={e=>e.target.checked?append([item]):(setDraftTouched(true),setSelected(v=>v.filter(x=>x.cn!==item.cn)))}/>
       <code>{item.cn}</code>
       <span><strong>{item.description}</strong></span>
      </label>)}
     </div>
     {hasMore&&<div className="fm-objectives-more">
      <button type="button" className="btn btn-secondary btn-sm" disabled={searchBusy}
       onClick={()=>setSearchPage(page=>page+1)}>
       {searchBusy?"Cargando más coincidencias…":"Mostrar más artículos"}
      </button>
     </div>}
    </div>}
    {!searchBusy&&unavailableCount>0&&<p className="fm-objectives-excluded">
     {unavailableCount} {unavailableCount===1?"artículo no aparece":"artículos no aparecen"} porque
     {unavailableCount===1?" no tiene":" no tienen"} un CN identificable en el catálogo.</p>}
    {!searchBusy&&!searchError&&results.length===0&&unavailableCount===0&&search.trim().length>=2&&
     <p className="fm-objectives-hint">No hay artículos identificables que coincidan con la búsqueda.</p>}
   </div>:
   <div id="simulator-paste-panel" role="tabpanel" aria-labelledby="simulator-paste-tab"
    className="fm-objectives-paste">
    <label>Pegar códigos nacionales
     <textarea rows={4} placeholder={"123456\n654321"} value={bulk}
      onChange={e=>{setBulk(e.target.value);setBulkError("");}}/></label>
    <div className="fm-objectives-paste-action">
     <span>{codes.length} CN {codes.length===1?"válido":"válidos"} detectados</span>
     <button type="button" className="btn btn-secondary" disabled={!codes.length||invalid.length>0||codes.length>1000||bulkBusy}
      onClick={()=>void addPastedCNs()}><Plus size={16}/> Añadir CN</button>
    </div>
    {invalid.length>0&&<p role="alert" className="fm-objectives-warning">
     Comprueba {invalid.length===1?"el código":"los "+invalid.length+" códigos"}: deben tener exactamente 6 dígitos.</p>}
    {codes.length>1000&&<p role="alert" className="fm-objectives-warning">Máximo 1.000 CN a la vez.</p>}
    {bulkBusy&&<LoadingStatus label="Consultando artículos y recuperando sus nombres…"/>}
    {bulkError&&<p role="status" className="fm-objectives-hint">{bulkError}</p>}
   </div>}
   <div className="fm-objectives-selected">
    <div className="fm-objectives-section-title"><strong>Productos seleccionados · {selected.length} CN</strong>
     <button type="button" className="btn btn-secondary btn-sm" disabled={!selected.length}
      onClick={()=>{setDraftTouched(true);setSelected([]);}}>Limpiar selección</button></div>
    {selected.length?<div className="fm-objectives-chips">{selected.map(item=><span key={item.cn} title={promotionProductLabel(item)+(item.referenceType==="farmatic"?" (referencia Farmatic)":"")}>
     <code>{item.cn}</code>{" - "}{promotionProductName(item)}
     <button type="button" aria-label={"Quitar "+item.cn}
      onClick={()=>{setDraftTouched(true);setSelected(s=>s.filter(x=>x.cn!==item.cn));}}><Trash2 size={13}/></button>
    </span>)}</div>:<p>Busca o pega CN para seleccionar los productos.</p>}
   </div>
  </section>
  <section className="card fm-objectives-card">
   <h2>2. {singlePharmacy?"Ventas y objetivos":"Farmacias, ventas y objetivos"}</h2>
   <div className={"fm-objectives-storage fm-objectives-storage-"+
    (draftTouched?"pending":currentMonthSaved?"saved":"preview")}
    role="status" aria-live="polite">
    <div className="fm-objectives-storage-icon" aria-hidden="true">
     {currentMonthSaved&&!draftTouched?<Check size={18}/>:<span>{draftTouched?"!":"i"}</span>}
    </div>
    <div><strong>{draftTouched?"Cambios sin guardar":
     currentMonthSaved?"Objetivos guardados para "+selectedMonthName:
          (isEditing?"Sin objetivos guardados"+(objectiveMonth?" para "+selectedMonthName:""):"Propuesta de objetivos para la simulación")}</strong>
     <p>{draftTouched?"Estás viendo cambios de esta sesión. Los objetivos guardados no cambiarán hasta que pulses «"+
      (isEditing?"Guardar objetivos":"Crear promoción con esta propuesta")+"».":
      currentMonthSaved?"Las unidades que aparecen en la tabla son las últimas guardadas, aunque no coincidan con el porcentaje seleccionado.":
            (isEditing?"Las unidades que se muestran por defecto son una propuesta calculada a partir de la referencia histórica y el porcentaje. Todavía no están guardadas.":"Puedes modificar las unidades libremente. Solo se guardarán como objetivos de una promoción cuando elijas las fechas y el mes en el siguiente paso.")}</p>
    </div>
   </div>
   {!singlePharmacy&&<div className="fm-objectives-pharmacies">{active.map(f=><label key={f.id}>
    <input type="checkbox" checked={selectedPharmacies.includes(String(f.id))}
     onChange={e=>{setDraftTouched(true);setSelectedPharmacies(ids=>e.target.checked?[...new Set([...ids,String(f.id)])]:
      ids.filter(id=>id!==String(f.id)));}}/>{f.name}</label>)}</div>}
   <div className="fm-objectives-custom">
    <label>Período desde <input type="date" value={customFrom} onChange={e=>{setDraftTouched(true);setCustomFrom(e.target.value);}}/></label>
    <label>Hasta <input type="date" min={customFrom||undefined} value={customTo}
     onChange={e=>{setDraftTouched(true);setCustomTo(e.target.value);}}/></label>
   </div>
   {!validRange&&<p role="alert" className="fm-objectives-warning">
    Selecciona un período válido de hasta 367 días para consultar las ventas.</p>}
   {historyBusy&&<div className="fm-objectives-history-progress"><LoadingStatus compact
    label={`Consultando ventas (${salesStatus.loaded}/${selectedCNs.length} CN) y stock (${stockStatus.loaded}/${selectedCNs.length} CN)…`}/></div>}
   <div className="fm-objectives-loading-frame" aria-busy={historyBusy}>
   <div className="fm-objectives-history-scroll">
    <table className={"fm-objectives-table fm-objectives-unified-table"+(baseline==="stock"?" fm-objectives-stock-mode":"")}><TableDownload name="Objetivos y existencias"/>
     <thead><tr>{showEstablishmentColumn&&<th>{creationWarehouses.length?"Establecimiento":"Farmacia"}</th>}
      {periods.map(p=><th key={p.id}><label className={"fm-objectives-base "+(baseline===p.id?"chosen":"")}>
       <input type="radio" name="simulator-objective-reference" value={p.id}
        checked={baseline===p.id} onChange={()=>{setDraftTouched(true);setBaseline(p.id);}}
        aria-label={"Usar "+p.label+" como base de objetivos"}/>
       <span>{p.label}</span></label><small>{p.id==="custom"?p.from+" — "+p.to:p.from.slice(0,7)}</small></th>)}
      <th title="Suma de unidades registradas de los CN seleccionados"><label className={"fm-objectives-base "+(baseline==="stock"?"chosen":"")}>
       <input type="radio" name="simulator-objective-reference" value="stock"
        checked={baseline==="stock"} onChange={()=>{setDraftTouched(true);setBaseline("stock");}}
        aria-label="Usar stock actual como base de objetivos"/>
       <span>Stock actual</span></label><small>Farmatic</small></th>
      {baseline!=="stock"&&<th>Incremento (%)</th>}<th>Objetivo</th>
     </tr></thead>
     <tbody>
      {chosenPharmacies.map(f=>{
       const id=String(f.id),pct=rate(id);
       return <tr key={id}>{showEstablishmentColumn&&<th>{f.name}</th>}
        {periods.map(p=><td key={p.id}>{!periodReady(p)?"Aún no disponible":salesCell(units(id,p.id))}</td>)}
        <td>{stockCell(stockUnits(id),!stockStatus.complete||stockPartial(id)||stockUnavailable)}</td>
        {baseline!=="stock"&&<td><div className="fm-objectives-rate-line"><div className="fm-objectives-rates">{[5,8,10,12,14].map(value=><button type="button"
         key={value} className={pct===value?"chosen":""} aria-pressed={pct===value}
         onClick={()=>{setDraftTouched(true);setRateByPharmacy(v=>({...v,[id]:value}));setManualTargets(v=>({...v,[id]:undefined}));}}>
         {value}%</button>)}</div>
         <label className="fm-objectives-rate-custom">
          <input type="number" min="-100" max="500" step="1" inputMode="numeric"
           aria-label={"Incremento personalizado "+f.name} value={rateByPharmacy[id]??5}
           onChange={e=>{const v=Number(e.target.value);
            if(Number.isInteger(v)&&v>=-100&&v<=500){
             setDraftTouched(true);
             setRateByPharmacy(old=>({...old,[id]:v}));
             setManualTargets(old=>({...old,[id]:undefined}));
            }}}/><span>%</span></label></div></td>}
        <td className="fm-objectives-goal-cell"><input type="number" min="0" step="1"
         aria-label={"Objetivo "+f.name} value={target(id)}
         onChange={e=>{setDraftTouched(true);setManualTargets(old=>({...old,[id]:e.target.value===""?"":
          String(Math.max(0,Math.round(Number(e.target.value)||0)))}));}}/>
         <small className={"fm-objectives-target-source "+(draftTouched?"is-pending":currentMonthSaved?"is-saved":"is-preview")}>
          {draftTouched?"Sin guardar":currentMonthSaved?"Guardado":"Propuesta"}
         </small></td>
       </tr>;
      })}
      {creationWarehouses.map((w,index)=>{
       const id=String(w.id);
       return <tr key={id} className="fm-objectives-warehouse">
        <th>{creationWarehouses.length===1?"Almacén":(w.name||"Almacén "+(index+1))}</th>
        {periods.map(p=><td key={p.id}>{!periodReady(p)?"Aún no disponible":salesCell(units(id,p.id))}</td>)}
        <td>{stockCell(stockUnits(id),!stockStatus.complete||stockPartial(id)||stockUnavailable)}</td>
        {baseline!=="stock"&&<td>—</td>}<td>—</td>
       </tr>;
      })}
      {showEstablishmentColumn&&<tr className="fm-objectives-summary"><th>{creationWarehouses.length?"Total farmacias + almacén":"Total"}</th>
       {periods.map(p=><td key={p.id}>{!periodReady(p)?"—":salesCell(totals(p.id))}</td>)}
       <td>{stockCell(hasStock?totalStock():null,!stockStatus.complete||stockUnavailable||historyIds.some(stockPartial)||missingStockCount>0||missingWarehouseStockCount>0)}</td>
       {baseline!=="stock"&&<td>—</td>}<td><strong>{selectedPharmacies.every(id=>target(id)!=="")?num(totalTarget()):"—"}</strong></td></tr>}
     </tbody>
    </table>
   </div>
   </div>
   {chosen.id!=="stock"&&!periodReady(chosen)&&<p role="status" className="fm-objectives-warning">
    La referencia elegida todavía no está disponible. Puedes seleccionar otra referencia histórica o indicar los objetivos manualmente; no se inventarán ventas futuras.</p>}
   {!historyBusy&&hasHistoryFailures&&<div role="alert" className="fm-objectives-warning fm-objectives-history-retry">
    <span>{historyError||[
      salesStatus.failed?`Faltan ventas de ${salesStatus.failed} CN.`:"",
      stockStatus.failed?`Falta stock de ${stockStatus.failed} CN.`:""
     ].filter(Boolean).join(" ")} Se conservan los datos recuperados; los lotes pendientes no se usan para propuestas automáticas.</span>
    <button type="button" className="btn btn-secondary btn-sm" onClick={()=>{setHistoryState(current=>current?{...current,data:{...current.data,done:false}}:current);setHistoryNonce(n=>n+1);}}>Reintentar pendientes</button>
   </div>}
   {stockStatus.done&&selectedCNs.length>0&&(stockUnavailable||missingStockCount>0||missingWarehouseStockCount>0||stockPartialIds.length>0)&&
    <p role="status" className="fm-objectives-stock-note">
     {stockUnavailable?"No se han podido consultar algunas existencias. Revisa las cifras antes de guardar. ":""}
     {!stockUnavailable&&stockPartialIds.length>0?"El stock parcial refleja las existencias registradas en Farmatic; algunas referencias no tienen stock informado. ":""}
     {missingStockCount>0?"En "+missingStockCount+" "+(missingStockCount===1?"farmacia":"farmacias")+
       " no hay stock registrado para esta selección; puedes ajustar su objetivo manualmente.":""}
     {missingWarehouseStockCount>0?" No hay stock registrado para esta selección en "+missingWarehouseStockCount+" "+(missingWarehouseStockCount===1?"almacén.":"almacenes."):""}
    </p>}
  </section>
  <section className="card fm-objectives-card fm-objectives-extraction" aria-label="Extracción de ventas">
   <div className="fm-objectives-extract-head"><h2>3. Extracción de ventas</h2></div>
   <DetalleVentas simulator directQuery={historyBusy?null:query} loading={historyBusy}
    pharmacies={pharmacies} warehouses={warehouses} pharmacyScopeIds={selectedPharmacies} connected={true}/>
  </section>
  <div className="fm-objectives-create">
   {saveError&&<p role="alert" className="fm-objectives-warning">{saveError}</p>}
   <button type="button" className="btn btn-primary" disabled={!canCreate}
    onClick={()=>void create()}><Check size={17}/> {savingObjectives?"Guardando…":isEditing?"Guardar objetivos":"Crear promoción con esta propuesta"}</button>
  </div>
 </div>;
}
