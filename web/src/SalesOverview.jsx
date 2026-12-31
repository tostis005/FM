import {ReportExport,ExportScope} from "./ReportExport.jsx";
import React,{useEffect,useMemo,useState} from "react";
import {Layers3,Search,Store} from "lucide-react";
import SalesCardHeading from "./SalesCardHeading.jsx";
import {euro,integer,numberFormatES} from "./localeES.js";
import DashboardInsights from "./DashboardInsights.jsx";
import {unpackCategories} from "./employeePerformance.js";
import {salesTicketWindows,mergeSalesTicketCounts,mapTicketWindows,employeeCategoryWindows} from "./salesTicketWindows.js";
import {mergeTicketActivity,mergeTicketFamilies} from "./salesTicketBreakdowns.js";
import "./salesOverview.css";

const money=value=>euro(Number(value)||0);
const number=value=>integer(Number(value)||0);
const percent=value=>numberFormatES({maximumFractionDigits:1}).format(value)+" %";
const normalize=value=>String(value||"").toLocaleLowerCase("es")
 .normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
export function useSalesOverviewData(resource,{clientSlug,period,pharmacyIds,reloadKey,enabled=true,granularity=""}){
 const token=[resource,clientSlug,period.from,period.to,pharmacyIds.join(","),reloadKey,granularity].join("|");
 const [result,setResult]=useState(null);
 useEffect(()=>{
  if(!period.valid||!enabled)return;
  const controller=new AbortController();
  const params=new URLSearchParams({desde:period.from,hasta:period.to});
  if(pharmacyIds.length)params.set("farmacias",pharmacyIds.join(","));
  let retryTimer=null,timeout=null;
  const load=async()=>{
   if(controller.signal.aborted)return;
   setResult(previous=>previous?.token===token&&previous.status==="loading"?previous:
    {token,status:"loading"});
   // El primer cierre mensual puede tardar en prepararse. No interrumpir
   // consultas válidas a los 40 s; la API tiene un límite mayor y controlado.
   const categoryResource=resource==="rendimiento-empleados-categorias";
   if(categoryResource)params.set("compacto","1");
   const employeeResource=["rendimiento-empleados-mensual","rendimiento-empleados-detalle","rendimiento-empleados-categorias"].includes(resource);
   // El informe de empleados consulta primero cierres persistentes de todo el
   // rango. Si faltan, el servidor los prepara una sola vez, por farmacia/mes.
   // No mantener una petición HTTP abierta durante una agregación de ventas.
   if(categoryResource||resource==="rendimiento-empleados-mensual"){
    params.set("preparar","1");
    try{
     timeout=setTimeout(()=>{
      if(!controller.signal.aborted){
       setResult({token,status:"error",error:"No se pudo contactar con el servicio de históricos. Vuelve a actualizar."});
       controller.abort();
      }
     },135000);
     const response=await fetch("/api/analytics/ventas/"+resource+"?"+params,{
      credentials:"same-origin",cache:"no-store",headers:{"X-Farmetrica-Cliente":clientSlug},signal:controller.signal
     });
     const body=await response.json().catch(()=>({}));
     clearTimeout(timeout);
     if(controller.signal.aborted)return;
     if(response.status===202&&body.status==="preparing"){
      setResult({token,status:"loading",message:"Preparando histórico de empleados ("+Number(body.missing||0)+
       " cierres pendientes). Los cierres ya calculados se conservan."});
      retryTimer=setTimeout(()=>void load(),Math.max(2000,Math.min(12000,Number(body.retryAfterMs)||3000)));
      return;
     }
     if(!response.ok)throw Error(body.error||"No se pudo consultar el histórico de empleados");
     if(!body.unsupported){
      const data=categoryResource?unpackCategories(body):body;
      if(!Array.isArray(data.rows)||categoryResource&&!Array.isArray(data.categories))
       throw Error("Respuesta incompleta del histórico de empleados");
      setResult({token,status:"ready",data});
      return;
     }
     // Un período excepcional fuera de la retención conserva la consulta original.
     params.delete("preparar");
    }catch(error){
     clearTimeout(timeout);
     if(!controller.signal.aborted)setResult({token,status:"error",error:error.message});
     return;
    }
   }
   const windows=categoryResource?employeeCategoryWindows(period.from,period.to):
    ["ticket-medio-rapido","ticket-actividad","ticket-familias"].includes(resource)||employeeResource?
     salesTicketWindows(period.from,period.to):null;
   // Cada tramo anual conserva el timeout del servidor. La consulta completa
   // de varios años ya no queda cortada por el plazo de una sola petición.
   const maxWait=windows?.length>1?
    Math.min(360000,Math.max(135000,Math.ceil(windows.length/(employeeResource?1:2))*105000)):135000;
   timeout=setTimeout(()=>{
    if(controller.signal.aborted)return;
    setResult({token,status:"error",
     error:"La consulta superó el tiempo máximo. Prueba un período menor o vuelve a actualizar."});
    controller.abort();
   },maxWait);
   try{
    let cached=null,remaining=windows;
    if(categoryResource&&windows.length>1&&windows.length<=25){
     // Un semestre o año ya cerrado no necesita una petición por bimestre.
     const query=new URLSearchParams(params);
     query.set("cierres","1");
     const fast=await fetch("/api/analytics/ventas/"+resource+"?"+query,{
      credentials:"same-origin",cache:"no-store",headers:{"X-Farmetrica-Cliente":clientSlug},signal:controller.signal
     }).then(res=>res.ok?res.json():null).catch(()=>null);
     if(controller.signal.aborted)return;
     if(fast&&!fast.missing&&Array.isArray(fast.categories)){
      const data=unpackCategories(fast);
      if(Array.isArray(data.rows)&&fast.pending?.length){
       cached=data;
       remaining=fast.pending;
      }else if(Array.isArray(data.rows)){
       clearTimeout(timeout);
       setResult({token,status:"ready",data});
       return;
      }
     }
    }
    if(windows?.length>1){
     const parts=await mapTicketWindows(remaining,async window=>{
      const query=new URLSearchParams(params);
      if(categoryResource&&window.ids?.length)query.set("farmacias",window.ids.join(","));
      query.set("desde",window.from);query.set("hasta",window.to);
      if(resource==="ticket-actividad")query.set("granularidad",granularity||"month");
      const response=await fetch("/api/analytics/ventas/"+resource+"?"+query,{
       credentials:"same-origin",cache:"no-store",
       headers:{"X-Farmetrica-Cliente":clientSlug},signal:controller.signal});
      const body=await response.json().catch(()=>({}));
      const part=categoryResource?unpackCategories(body):body;
      if(!response.ok)throw Error(part.error||"No se pudieron consultar los tickets");
      if(resource==="ticket-medio-rapido"&&(!Array.isArray(part.pharmacies)||!Number.isFinite(Number(part.tickets)))||
       resource==="ticket-actividad"&&(!Array.isArray(part.sellers)||!Array.isArray(part.series))||
       resource==="ticket-familias"&&!Array.isArray(part.families)||
       employeeResource&&!Array.isArray(part.rows)||categoryResource&&!Array.isArray(part.categories))
       throw Error("Respuesta de tickets incompleta");
      return part;
     },{concurrency:resource==="ticket-familias"||employeeResource?1:2,onProgress:(done,total)=>{
      if(!controller.signal.aborted)setResult({token,status:"loading",
       message:"Consultando tickets históricos ("+done+" de "+total+" tramos)…"});
     }});
     if(cached)parts.unshift(cached);
     clearTimeout(timeout);
     if(!controller.signal.aborted)setResult({token,status:"ready",
      data:resource==="ticket-medio-rapido"?mergeSalesTicketCounts(parts):
       resource==="ticket-actividad"?mergeTicketActivity(parts):
       employeeResource?{rows:parts.flatMap(p=>p.rows),...(categoryResource?{categories:[...new Map(parts.flatMap(p=>p.categories).map(c=>[JSON.stringify([c.pharmacyId,c.categoryId]),c])).values()]}:{})}:mergeTicketFamilies(parts)});
     return;
    }
    if(resource==="ticket-actividad")params.set("granularidad",granularity||"month");
    const response=await fetch("/api/analytics/ventas/"+resource+"?"+params,{
     credentials:"same-origin",cache:"no-store",
     headers:{"X-Farmetrica-Cliente":clientSlug},signal:controller.signal
    });
    const body=await response.json().catch(()=>({}));
    const data=categoryResource?unpackCategories(body):body;
    clearTimeout(timeout);
    if(controller.signal.aborted)return;
    if(response.status===202&&data.status==="preparing"){
     setResult({token,status:"loading",
      message:"Preparando histórico de ventas ("+Number(data.missing||0)+
       " cierres pendientes). Las próximas consultas reutilizarán estos datos."});
     retryTimer=setTimeout(()=>void load(),Math.max(2000,Math.min(12000,
      Number(data.retryAfterMs)||6000)));
     return;
    }
    if(!response.ok)throw Error(data.error||"No se pudo consultar el análisis");
    if(categoryResource&&(!Array.isArray(data.categories)||!Array.isArray(data.rows)))throw Error("Respuesta incompleta del maestro de categorías");
    setResult({token,status:"ready",data});
   }catch(error){
    clearTimeout(timeout);
    if(!controller.signal.aborted)
     setResult({token,status:"error",error:error.message});
   }
  };
  void load();
  return()=>{clearTimeout(retryTimer);clearTimeout(timeout);controller.abort()};
 },[token,period.valid,enabled,resource,clientSlug,granularity]);
 return !period.valid?{status:"empty"}:!enabled?{status:"loading"}:
  result?.token===token?result:{status:"loading"};
}
function Status({result,empty}){
 if(result.status==="loading")return <p className="fm-so-status" role="status">
  {result.message||"Consultando ventas documentadas…"}
 </p>;
 if(result.status==="error")return <p className="fm-so-status fm-so-error" role="alert">{result.error}</p>;
 return <p className="fm-so-status">{empty}</p>;
}
function FamilyRanking({result,tickets,familyTickets,onNeedTickets}){
 const [mode,setMode]=useState("sales");
 const [search,setSearch]=useState("");
 const data=result.data||{};
 const families=Array.isArray(data.families)?data.families:[];
 const ticketCounts=new Map((familyTickets.data?.families||[]).map(f=>
  [normalize(f.key),Number(f.tickets)||0]));
 const metric=family=>mode==="sales"?Number(family.sales)||0:
  ticketCounts.get(normalize(family.name))||0;
 const rows=useMemo(()=>families.filter(f=>normalize(f.name).includes(normalize(search)))
  .sort((a,b)=>Number(b.classified)-Number(a.classified)||
   metric(b)-metric(a)||String(a.name).localeCompare(String(b.name),"es")),
  [families,mode,search,familyTickets.data]);
 const maximum=Math.max(1,...rows.map(r=>Math.max(0,metric(r))));
 const shareTotal=mode==="sales"?Number(data.totalSales)||0:Number(tickets.data?.tickets)||0;
 const switched=()=>{setMode("tickets");onNeedTickets()};
 return <section className="card fm-so-family" aria-busy={result.status==="loading"||
  mode==="tickets"&&familyTickets.status==="loading"}>
  <ReportExport name="Ventas por familias" disabled={!rows.length} data={()=>[["Familia",mode==="sales"?"Importe":"Tickets"],...rows.map(r=>[r.name,metric(r)])]}/><SalesCardHeading icon={Layers3} title="Ventas por familias"/>
  <div className="fm-so-controls">
   <label className="fm-so-search"><Search size={15}/><input type="search" value={search}
     onChange={e=>setSearch(e.target.value)} placeholder="Buscar familia…" aria-label="Buscar en ranking de familias"/></label>
   <div className="fm-so-segment" role="group" aria-label="Indicador de familias">
    <button type="button" aria-pressed={mode==="sales"} className={mode==="sales"?"is-active":""}
     onClick={()=>setMode("sales")}>Importe (€)</button>
    <button type="button" aria-pressed={mode==="tickets"} className={mode==="tickets"?"is-active":""}
     onClick={switched}>Ventas (tickets)</button>
   </div>
  </div>
  {result.status!=="ready"?<Status result={result} empty="Selecciona un período válido."/>:
   mode==="tickets"&&familyTickets.status!=="ready"?
    <Status result={familyTickets} empty="Selecciona un período válido."/>:
   !families.length?<Status result={{status:"empty"}} empty="No hay ventas registradas para estos filtros."/>:
   !rows.length?<Status result={{status:"empty"}} empty="No hay familias que coincidan con la búsqueda."/>:
   <>
    <div className="fm-so-list-meta"><span>{number(rows.length)} familias</span></div>
    <div className="fm-so-rank-scroll" role="region" tabIndex={0} aria-label="Ranking de familias con desplazamiento vertical">
     <ol className="fm-so-rank-list">{rows.map((family,index)=>{
      const value=metric(family);
      // Un ticket mixto puede estar presente en más de una familia.
      const ratio=shareTotal>0?value/shareTotal*100:null;
      return <li key={family.key} className={"fm-so-rank-row"+(!family.classified?" is-pending":"")}>
       <span className="fm-so-rank-index">{family.classified?String(index+1).padStart(2,"0"):"—"}</span>
       <div className="fm-so-rank-main">
        <div className="fm-so-rank-label">
         <span className="fm-so-family-name" title={family.name}>{family.name}</span>
         {family.segments?.length>1&&<span className="fm-so-mixed">Med. + Para.</span>}
         {!family.classified&&<span className="fm-so-mixed">Pendiente</span>}
         <strong>{mode==="sales"?money(value):number(value)+" tickets"}</strong>
        </div>
        <div className="fm-so-track"><div style={{width:Math.max(0,value)/maximum*100+"%"}}/></div>
       </div>
       <span className="fm-so-rank-share">{ratio==null||!Number.isFinite(ratio)?"":percent(ratio)}</span>
      </li>;
     })}</ol>
    </div>
   </>}
 </section>;
}
function PharmacySales({activity,tickets,selectedPharmacies}){
 const [mode,setMode]=useState("sales");
 // Utilizar los agregados ya disponibles de vendedor sin nuevas consultas.
 const sellers=Array.isArray(activity.data?.vendedores?.sellers)?
  activity.data.vendedores.sellers:[];
 const totalsBySite=new Map();
 for(const seller of sellers){
  const id=String(seller.pharmacyId);
  const previous=totalsBySite.get(id)||{sales:0,units:0};
  previous.sales+=Number(seller.sales)||0;
  previous.units+=Number(seller.units)||0;
  totalsBySite.set(id,previous);
 }
 const ticketsBySite=new Map((tickets.data?.pharmacies||[]).map(p=>[
  String(p.id),Number(p.tickets)||0
 ]));
 const sites=selectedPharmacies.map(p=>({
  id:String(p.id),name:p.name,
  sales:totalsBySite.get(String(p.id))?.sales||0,
  units:totalsBySite.get(String(p.id))?.units||0,
  tickets:ticketsBySite.get(String(p.id))
 })).sort((a,b)=>(Number(b[mode])||0)-(Number(a[mode])||0));
 const maximum=Math.max(1,...sites.map(p=>Math.max(0,Number(p[mode])||0)));
 return <section className="card fm-so-pharmacies" aria-busy={activity.status==="loading"}>
  <ReportExport name="Ventas por farmacia" disabled={activity.status!=="ready"} data={()=>[["Farmacia",mode==="sales"?"Importe":"Tickets"],...sites.map(r=>[r.name,r[mode]])]}/><SalesCardHeading icon={Store} title="Ventas por farmacia"/>
  <div className="fm-so-controls fm-heat-controls">
   <div className="fm-so-segment" role="group" aria-label="Indicador por farmacia">
    <button type="button" aria-pressed={mode==="sales"} className={mode==="sales"?"is-active":""}
     onClick={()=>setMode("sales")}>Importe (€)</button>
    <button type="button" aria-pressed={mode==="tickets"} className={mode==="tickets"?"is-active":""}
     onClick={()=>setMode("tickets")}>Ventas (tickets)</button>
   </div>
  </div>
  {activity.status!=="ready"?
   <Status result={activity} empty="Selecciona un período válido."/>:
   mode==="tickets"&&tickets.status!=="ready"?<Status result={tickets} empty="Sin tickets."/>:
   <div className="fm-so-sites">{sites.map(p=><div className="fm-so-site" key={p.id}>
    <div className="fm-so-site-name">
     <span>{p.name}</span>
     <strong>{mode==="sales"?money(p.sales):number(p.tickets)+" tickets"}</strong>
    </div>
    <div className="fm-so-track">
     <div style={{width:Math.max(0,Number(p[mode])||0)/maximum*100+"%"}}/>
    </div>
    {tickets.status==="ready"&&<small>Ticket medio {p.tickets?money(p.sales/p.tickets):"—"}</small>}
   </div>)}</div>}
 </section>;
}
export default function SalesOverview({clientSlug,period,pharmacyIds=[],pharmacies=[],reloadKey=0,
 enabled=true,tickets,ticketActivity=null,onRequestTickets=()=>{},onNavigate=()=>{},canNavigate=()=>false}){
 const [view,setView]=useState("Resumen");
 const scope={clientSlug,period,pharmacyIds,reloadKey,enabled};
 const [needFamilyTickets,setNeedFamilyTickets]=useState(false);
 const familyTickets=useSalesOverviewData("ticket-familias",{
  clientSlug,period,pharmacyIds,reloadKey,enabled:enabled&&needFamilyTickets
 });

 // Una sola solicitud y un único escaneo diferencial para todas las gráficas.
 const panorama=useSalesOverviewData("panorama",scope);
 const families=panorama.status==="ready"?
  {status:"ready",data:panorama.data?.familias}:panorama;
 const activity=panorama.status==="ready"?
  {status:"ready",data:panorama.data?.actividad}:panorama;
 const selectedPharmacies=pharmacyIds.length?
  pharmacies.filter(p=>pharmacyIds.map(String).includes(String(p.id))):pharmacies;
 const showPharmacySales=selectedPharmacies.length>1;
 return <>
  <div className="fm-so-segment" role="group" aria-label="Facturación global" style={{flexWrap:"wrap",marginBottom:14}}>
   {["Resumen","Cuadro de ventas","Farmacias"].map(name=><button type="button" key={name} aria-pressed={view===name} className={view===name?"is-active":""} onClick={()=>setView(name)}>{name}</button>)}
  </div>
  {view!=="Resumen"?<AnnualSales scope={scope} sites={selectedPharmacies} view={view} onSite={()=>setView("Farmacias")}/>:<>
  <div className="fm-so-overview" aria-label="Análisis global de ventas">
   <div className={"fm-so-grid"+(!showPharmacySales?" fm-so-grid-single":"")}>
    <FamilyRanking result={families} tickets={tickets||{status:"loading"}}
     familyTickets={familyTickets} onNeedTickets={()=>setNeedFamilyTickets(true)}/>
    {showPharmacySales&&<PharmacySales activity={activity} tickets={tickets||{status:"loading"}}
     selectedPharmacies={selectedPharmacies}/>}
   </div>
  </div>
  <DashboardInsights mode="ventas" clientSlug={clientSlug} period={period}
   pharmacyIds={pharmacyIds} pharmacies={pharmacies} reloadKey={reloadKey}
   salesActivity={activity} ticketActivity={ticketActivity} onRequestTickets={onRequestTickets}
    onNavigate={onNavigate} canNavigate={canNavigate}/>
  </>}
 </>;
}


// El consolidado usa los documentos totales, incluidos los tickets mixtos.
const salesMonths="Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre".split(" ");
function salesIndex(rows){
 const index=new Map();
 for(const r of rows){
  if(r.kind!=="total"&&r.kind!=="segment")continue;
  const key=String(r.pharmacyId)+"|"+Number(r.month.slice(5,7));
  if(!index.has(key))index.set(key,{total:0,med:0,para:0,tickets:0,seen:false,split:false});
  const item=index.get(key);
  function add(k,v){item[k]=item[k]!=null&&Number.isFinite(v)?item[k]+v:null}
  if(r.kind==="total"){
   add("total",r.sales);add("tickets",r.tickets);item.seen=true;
  }else{
   item.split=true;
   if(r.family==="MEDICACION")add("med",r.sales);
   if(r.family==="PARAFARMACIA")add("para",r.sales);
  }
 }
 return index;
}
function salesSum(index,ids,start,end){
 const out={total:0,med:0,para:0,tickets:0};
 for(const id of ids)for(let m=start;m<=end;m++){
  const item=index.get(id+"|"+m);
  for(const key of Object.keys(out)){
   const v=item?.seen&&(item.split||key==="total"||key==="tickets"||item.tickets===0)?item[key]:null;
   out[key]=out[key]!=null&&v!=null?out[key]+v:null;
  }
 }
 out.mean=out.tickets>0&&out.total!=null?out.total/out.tickets:null;
 out.other=out.total!=null&&out.med!=null&&out.para!=null?out.total-out.med-out.para:null;
 return out;
}
const salesRatio=(a,b)=>a!=null&&b>0?100*a/b:null;
const salesDiff=(a,b)=>a!=null&&b!=null?Math.round((a-b)*100)/100:null;
function salesPair(a,b){const d=salesDiff(b,a);return [a??null,b??null,d,salesRatio(d,a)]}

function AnnualSales({scope,sites,view,onSite}){
 const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Madrid"}).format(new Date());
 const last=new Date(today.slice(0,7)+"-01T00:00:00Z");
 last.setUTCDate(0);
 const max=last.toISOString().slice(0,7);
 const [cut,setCut]=useState(max),[retry,setRetry]=useState(0);
 const year=Number(cut.slice(0,4)),end=Number(cut.slice(5)),prior=year-1;
 const config={...scope,reloadKey:scope.reloadKey+"-"+retry};
 const before=useSalesOverviewData("rendimiento-empleados-categorias",{...config,
  period:{valid:true,from:prior+"-01-01",to:prior+"-12-31"}});
 const now=useSalesOverviewData("rendimiento-empleados-categorias",{...config,
  period:{valid:true,from:year+"-01-01",to:new Date(Date.UTC(year,end,0)).toISOString().slice(0,10)}});
 const old=useMemo(()=>salesIndex(before.data?.rows||[]),[before.data]);
 const cur=useMemo(()=>salesIndex(now.data?.rows||[]),[now.data]);
 const [chosen,setChosen]=useState("");
 const site=sites.find(p=>String(p.id)===chosen)||sites[0];
 const detail=view!=="Cuadro de ventas";
 const ids=detail&&site?[site.id]:sites.map(p=>p.id);
 const a=salesSum(old,ids,1,end),b=salesSum(cur,ids,1,end),full=salesSum(old,ids,1,12);
 const ready=before.status==="ready"&&now.status==="ready"&&!!site;
 const error=before.error||now.error;
 const rows=[];
 const segments=[["med","Farmacia · Medicación"],["para",scope.clientSlug==="ampedia"?"Ampedia Mercantil · Parafarmacia":"Parafarmacia"]];
 const pairLabels=name=>[name+" "+prior,name+" "+year,"Δ €","Δ %"];
 const headers=detail?["Mes",...pairLabels("Farmacia"),...pairLabels("Parafarmacia"),...pairLabels("Consolidado")]:
  ["Punto de venta",...pairLabels("Ventas"),prior+" completo","Peso %"];
 headers.push("Oper. "+prior,"Oper. "+year,"Δ oper.","Ticket "+prior,"Ticket "+year);
 const activity=(x,y)=>[x.tickets,y.tickets,salesDiff(y.tickets,x.tickets),x.mean,y.mean];
 function monthly(label,x,y,strong=false){
  rows.push({strong,cells:[label,...["med","para","total"].flatMap(k=>salesPair(x[k],y[k])),...activity(x,y)]});
 }
 function group(label,x,y,z,id){
  rows.push({strong:true,id,cells:[label,...salesPair(x.total,y.total),z.total,salesRatio(y.total,b.total),...activity(x,y)]});
  if(id==null)return;
  for(const [k,name] of [...segments,["other","Sin clasificar"]]){
   if(k==="other"&&![x,y,z].some(t=>Math.abs(t.other)>.005))continue;
   rows.push({cells:[name,...salesPair(x[k],y[k]),z[k],salesRatio(y[k],y.total),null,null,null,null,null]});
  }
 }
 if(ready&&detail){
  salesMonths.forEach((name,i)=>monthly(name,salesSum(old,ids,i+1,i+1),i<end?salesSum(cur,ids,i+1,i+1):{}));
  monthly("Total comparable",a,b,true);
  monthly(prior+" completo",full,{},true);
 }else if(ready){
  for(const p of sites)group(p.name,salesSum(old,[p.id],1,end),salesSum(cur,[p.id],1,end),salesSum(old,[p.id],1,12),p.id);
  group("Total grupo",a,b,full);
 }
 const title=(detail?site?.name:view)+" · Enero – "+salesMonths[end-1]+" "+year+" vs. "+prior;
 return <section className="card fm-annual">
  <style>{`
   .fm-annual{min-width:0;position:relative;padding:18px}
   .fm-annual table{border-collapse:separate;border-spacing:0;font-size:13px;width:100%;white-space:nowrap}
   .fm-annual :is(td,th){padding:10px;text-align:right;border-bottom:1px solid #dceae5}
   .fm-annual th{background:#145749;color:white}
   .fm-annual tr>*:first-child{position:sticky;left:0;text-align:left;background:#fff}
   .fm-annual tr th:first-child{background:#145749}
   .fm-annual .subtotal td{background:#e8f5ef;font-weight:700}
   .fm-annual .subtotal td:first-child{background:#e8f5ef}
   .fm-annual button.site{border:0;background:transparent;color:#08684d;font:inherit;cursor:pointer;text-decoration:underline}
   .fm-annual select{padding:7px;border:1px solid #bdd6ce;border-radius:8px;background:white;color:inherit}
  `}</style>
  <div style={{display:"flex",gap:16,flexWrap:"wrap",paddingRight:42}}>
   <label>Acumulado hasta <select value={cut} onChange={e=>setCut(e.target.value)}>
    {Array.from({length:60},(_,i)=>{const d=new Date(Date.UTC(last.getUTCFullYear(),last.getUTCMonth()-i,1));
     const value=d.toISOString().slice(0,7);return <option key={value} value={value}>{salesMonths[d.getUTCMonth()]} {d.getUTCFullYear()}</option>})}
   </select></label>
   {detail&&<label>Farmacia <select value={site?.id??""} onChange={e=>setChosen(e.target.value)}>
    {sites.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
  </div>
  <ReportExport kind="table" visualTable name={title} disabled={!ready} data={()=>[headers.map((h,i)=>h.startsWith("Δ")&&h!=="Δ oper."?headers[i-(h==="Δ €"?2:3)].split(" ")[0]+" "+h:h),...rows.map(r=>r.cells.map((v,i)=>v==null?"":headers[i].endsWith("%")?percent(v):v))]}/>
  {!site?<p>Sin farmacias seleccionadas.</p>:error?<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>Reintentar</button></p>:!ready?<p role="status">Preparando comparativa mensual…</p>:<>
   <h3>{title}</h3>
   {detail&&<p>{segments.map(([k,name])=><span key={k} style={{marginRight:22}}>{name} <b>{salesRatio(b[k],b.total)==null?"—":percent(salesRatio(b[k],b.total))}</b></span>)}
   {Math.abs(b.other)>.005&&<>Sin clasificar {money(b.other)}</>}</p>}
   <div style={{overflowX:"auto"}}><table>
    <thead><tr>{headers.map((h,i)=><th key={i}>{h}</th>)}</tr></thead>
    <tbody>{rows.map(({strong,cells,id},j)=><tr key={j} className={strong?"subtotal":""}>
     {cells.map((v,i)=>{
      const h=headers[i],change=h.startsWith("Δ")&&v!=null&&v!==0;
      const val=v==null?"—":!i?v:h.endsWith("%")?percent(v):/oper/i.test(h)?number(v):money(v);
      return <td key={i} style={change?{color:v>0?"#087354":"#ae352c",background:v>0?"#e1f6e9":"#ffebe6"}:{}}>
       {!i&&id!=null?<button className="site" onClick={()=>{setChosen(String(id));onSite()}}>{v}</button>:<>{change&&v>0?"+":""}{val}</>}
      </td>})}
    </tr>)}</tbody>
   </table></div>
   <small>— Sin datos o no aplicable. Los meses posteriores al corte se excluyen del total comparable. {detail?"El consolidado incluye ventas sin clasificar.":"Peso de cada farmacia sobre el grupo y de cada segmento sobre su farmacia."}</small>
  </>}
 </section>;
}
