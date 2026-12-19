import React,{useEffect,useState} from "react";
import LaboratoryPicker from "./LaboratoryPicker.jsx";
import {loadPromotionLaboratories} from "./farmaciasApi.js";
import {matchPromotionLaboratory,promotionLaboratoryName} from "./promotionLaboratories.js";

export default function PromotionLaboratoryField({clientSlug,promotion,onChange}){
 const [state,setState]=useState({items:[],loading:true,error:""});
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  setState({items:[],loading:true,error:""});
  loadPromotionLaboratories(clientSlug,controller.signal).then(data=>{
   if(!controller.signal.aborted)setState({items:Array.isArray(data.items)?data.items:[],loading:false,error:""});
  }).catch(error=>{
   if(!controller.signal.aborted)setState({items:[],loading:false,error:error.message||"No se pudo cargar el catálogo"});
  });
  return()=>controller.abort();
 },[clientSlug,retry]);
 const {items,loading,error}=state;
 const name=promotionLaboratoryName(promotion);
 const matched=matchPromotionLaboratory(promotion,items);
 const storedKey="__stored_promotion_laboratory__";
 const options=[{key:"",name:"Sin laboratorio"},...items,
  ...(name&&!matched?[{key:storedKey,name}]:[])];
 const selected=matched?.key||(name?storedKey:"");
 // Vincular al maestro el valor histórico únicamente si es inequívoco.
 useEffect(()=>{
  if(matched&&!promotion.laboratoryKey)onChange({laboratoryKey:matched.key,laboratory:matched.name,subtitle:matched.name});
 },[matched?.key,promotion.laboratoryKey]);
 function select(key){
  if(key===storedKey)return;
  const item=items.find(item=>item.key===key);
  onChange({laboratoryKey:item?.key||"",laboratory:item?.name||"",subtitle:item?.name||""});
 }
 return <div className="field">
  <span className="field-label">Laboratorio</span>
  <LaboratoryPicker laboratories={options} selected={selected} loading={loading} onSelect={select}
   showAllOnFocus emptySelectionAsPlaceholder ariaLabel="Laboratorio de la promoción" placeholder="Buscar laboratorio del maestro…"/>
  {error&&<small role="alert">{error}. <button type="button" className="btn btn-secondary btn-sm" onClick={()=>setRetry(n=>n+1)}>Reintentar</button></small>}
  {!loading&&!error&&name&&!matched&&<small>Laboratorio histórico: selecciona su equivalente del maestro para vincularlo.</small>}
 </div>;
}
