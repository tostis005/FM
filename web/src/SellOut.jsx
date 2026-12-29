import React,{useEffect,useState,useMemo} from "react";
import {ResponsiveContainer,BarChart,Bar,CartesianGrid,Legend,XAxis,YAxis,Tooltip,PieChart,Pie,Cell} from "recharts";
import {MultiSelectFilter} from "./MultiSelectFilter.jsx";
import {ReportExport} from "./ReportExport.jsx";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {LoadingPanel,KpiValue} from "./LoadingState.jsx";
import {TrendingUp,PieChart as PieIcon,Package,BarChart3,Search} from "lucide-react";
import LaboratoryPicker from "./LaboratoryPicker.jsx";
import {useLaboratoryOptions} from "./useLabQuery.js";
import {euro,decimal,integer,percentage,dateES} from "./localeES.js";
import ListTable from "./ListTable.jsx";
import {searchText} from "./listLogic.js";
import SalesCardHeading from "./SalesCardHeading.jsx";
import "./moduleDemo.css";
import "./salesOverview.css";
const periods=SALES_PERIODS.filter(([id])=>!["all","60"].includes(id));
import "./sellOut.css";
import {loadSellOut} from "./sellOutPeriods.js";

const tableMetrics=["units","net","gross"];
const metrics={units:"Unidades",net:"PVP con descuento",gross:"PVP sin descuento",cost:"Compras externas"};
const descriptions={gross:"Cantidad por PVP unitario de la venta.",net:"PVP menos descuentos de línea y operación. Si falta el desglose histórico, se reparte el descuento del ticket proporcionalmente al importe de las líneas."};
const fmt=(n,k)=>k==="units"?decimal(n):euro(n);
const pct=n=>percentage(n==null?null:n*100);
const exportTitle=(label,k)=>k==="units"?label:label+" (€)";
const sum=(rows,k)=>rows.some(r=>r[k]==null)?null:rows.reduce((a,r)=>a+r[k],0);
const diff=(a,b)=>a==null||b==null?null:Math.round((a-b)*100)/100;
const growth=(a,b)=>b>0&&a!=null?pct(diff(a,b)/b):"—";
const distinct=values=>[...new Set(values)].sort((a,b)=>a.localeCompare(b,"es"));
function prior(d){
 const x=new Date(d+"T00:00:00Z");
 x.setUTCFullYear(x.getUTCFullYear()-1);
 if(d.endsWith("02-29"))x.setUTCDate(0);
 return x.toISOString().slice(0,10);
}
function months(a,b){
 if(!a||!b||a>b||(Date.parse(b)-Date.parse(a))/86400000>1096)return [];
 const result=[];
 for(let d=new Date(a.slice(0,7)+"-01");d.toISOString().slice(0,10)<=b;d.setUTCMonth(d.getUTCMonth()+1))
  result.push(d.toISOString().slice(0,7));
 return result;
}
const point=s=>s==="ALMACEN"?"WAO":s;
const colors=["#087960","#e3a035","#366dad","#8858a8","#bd5164","#55848c"];

const monthLabel=iso=>new Intl.DateTimeFormat("es-ES",{month:"short",year:"2-digit",timeZone:"UTC"}).format(new Date(iso+"-01"));
function Segments({label,value,options,onChange}){
 return <div className="fm-so-segment" role="group" aria-label={label}>
  {options.map(([id,text])=><button type="button" className={value===id?"is-active":""}
   key={String(id)} aria-pressed={value===id} onClick={()=>onChange(id)}>{text}</button>)}
 </div>;
}
function breakdown(labels,metric){
 const format=(row,i)=>i===4?growth(row[1],row[2]):fmt(row[i],metric);
 const columns=labels.map((label,i)=>i===0?
  {key:"site",label,filterMode:"multi",value:r=>r[0],render:r=><strong>{r[0]}</strong>}:
  {key:"value"+i,label,filterMode:"text",value:r=>r[i],filterText:r=>format(r,i),
   exportLabel:i===1?exportTitle("Total · "+metrics[metric],metric):i===4?"Variación (%)":exportTitle(label,metric),
   exportValue:r=>i===4&&r[i]!=null?Number((r[i]*100).toFixed(2)):r[i],
   render:r=><span className="td-number">{format(r,i)}</span>});
 return [columns[0],...columns.slice(5),...columns.slice(1,5)];
}
function totals(rows){
 const result=rows[0].map((_,i)=>i===0?"Total":sum(rows,i));
 result[3]=diff(result[1],result[2]);
 result[4]=result[3]!=null&&result[2]>0?result[3]/result[2]:null;
 return result;
}
function MonthlyPreview({rows,metric}){
 return <section className="card fm-so-family sell-preview" aria-live="polite">
  <SalesCardHeading icon={BarChart3} title="Meses consultados"/>
  <p className="fm-so-list-meta">Vista previa de ventas del período seleccionado. El desglose por farmacia y los totales aparecerán al terminar.</p>
  {distinct(rows.map(r=>r.mon)).map(mon=>{
   const month=rows.filter(r=>r.mon===mon);
   return <div key={mon} className="fm-so-site-name">
    <strong>{monthLabel(mon)}</strong><span>{fmt(sum(month,"units"),"units")} uds.</span>
    <span>{fmt(sum(month,metric),metric)} · {metrics[metric]}</span>
   </div>;
  })}
 </section>;
}
export default function SellOut({clientSlug,pharmacies=[],warehouses=[]}){
 const locations=[...pharmacies,...warehouses.filter(w=>w.active!==false&&[w.sourceCode,w.databaseCode].includes("ALMACEN")).map(w=>({...w,name:"WAO · Online"}))];
 const [form,set]=useState(()=>{
  const shared=readSharedReportFilters(clientSlug,new Set(periods.map(([key])=>key)));
  const period=["3","6","12","24","36","last_year","this_year"].includes(shared.period)||
   (shared.period==="custom"&&shared.customFrom?.slice(0,7)<shared.customTo?.slice(0,7))?shared.period:"12";
  return {customFrom:"",customTo:"",...shared,period,pharmacyIds:reconcilePharmacyIds(shared.pharmacyIds,locations),lab:[],brand:[],compare:"prior"};
 });
 const [asOf,refresh]=useState(()=>new Date()),[updated,stamp]=useState(null);
 const tz=clientSlug==="ampedia"?"Europe/Madrid":Intl.DateTimeFormat().resolvedOptions().timeZone;
 const period=resolveSalesPeriod(form.period,asOf,{from:form.customFrom,to:form.customTo},tz);
 const start=period.valid?prior(period.from):"",finish=period.valid?prior(period.to):"";
 const base=form.compare==="custom"?form.base:form.compare==="full"?finish.slice(0,4)+"-01-01":start;
 const end=form.compare==="custom"?form.end:form.compare==="full"?finish.slice(0,4)+"-12-31":finish;
 const invalid=!period.valid?period.reason:!base||!end||base>end?"Revisa las fechas de comparación.":"";
 const query=useMemo(()=>({desde:period.from,hasta:period.to,base,end,lab:form.lab,brand:form.brand,farmacias:form.pharmacyIds.join(",")}),
  [period.from,period.to,base,end,form.lab,form.brand,form.pharmacyIds,asOf]);
 function shared(patch){
  set(f=>({...f,...patch}));
  updateSharedReportFilters(clientSlug,patch);
 }
 function dates(customFrom,customTo){shared({period:"custom",customFrom,customTo})}
 function pickPeriod(key){
  if(key==="custom")dates(form.customFrom||period.from,form.customTo||period.to);
  else shared({period:key});
 }
 const [preview,setPreview]=useState([]);
 const [progress,showProgress]=useState("");
 const [options,setOptions]=useState([]);
 const [rows,save]=useState(null),[error,fail]=useState("");
 const [metric,selectMetric]=useState("gross"),[preferredMode,view]=useState("mon"),[bySite,split]=useState(false);
 const [search,find]=useState(""),[limit,more]=useState(10);
 const [detailStatus,detail]=useState(""),[detailError,detailFail]=useState("");
 const lastPanel=React.useRef(null);
 const [refreshKey,force]=useState("");
 const labs=useLaboratoryOptions(clientSlug,form.pharmacyIds,refreshKey);
 const items=labs.data?.items||[];
 const brandOptions=distinct([...form.brand,...options.map(r=>r.brand).filter(b=>b&&b!=="Sin marca")]);
 const availableBrands=brandOptions.length>0;
 const mode=preferredMode==="brand"&&!availableBrands?"mon":preferredMode;
 const selectLabs=lab=>{
  set(f=>({...f,lab,brand:[]}));
  setOptions([]);view("mon");
 };
 useEffect(()=>{
  if(invalid)return;
  const ctrl=new AbortController();
  const filtered=query.lab.length>0||query.brand.length>0;
  save(null);setPreview([]);fail("");showProgress("");detail("");detailFail("");
  const request=async part=>{
   ctrl.signal.throwIfAborted();
   const params=new URLSearchParams();
   Object.entries(part).forEach(([k,v])=>[v].flat().forEach(x=>params.append(k,x)));
   if(refreshKey)params.set("refrescar",refreshKey);
   const r=await fetch("/api/analytics/ventas/sell-out?"+params,{headers:{"X-Farmetrica-Cliente":clientSlug},cache:"no-store",signal:ctrl.signal});
   const data=await r.json().catch(()=>null);
   if(!r.ok||!Array.isArray(data))throw Object.assign(Error(data?.error||"No se pudo cargar el informe. Prueba con un período más corto."),{status:r.status});
   return data;
  };
  const load=async()=>{
   let ready=false;
   const update=(i,n)=>{
    if(!ctrl.signal.aborted){
     const label=n>1?" · Tramo "+i+" de "+n:"";
     if(ready)detail("Consultando marcas y productos…"+label);
     else showProgress(label);
    }
   };
   const preview=(monthRows,through)=>{
    if(!ctrl.signal.aborted&&!ready)setPreview(prev=>{const done=monthRows.filter(r=>r.mon<through.slice(0,7));return prev[0]?.closure||distinct(done.map(r=>r.mon)).length>=distinct(prev.map(r=>r.mon)).length?done:prev});
   };
   try{
    let data;
    if(!filtered){
     // Cambiar la referencia sólo afecta al resumen mensual.
     const key=JSON.stringify([clientSlug,query.desde,query.hasta,query.farmacias,refreshKey,locations.map(x=>x.id)]);
     const summary=await loadSellOut({...query,parte:"resumen"},request,update,preview,366);
     ctrl.signal.throwIfAborted();
     save(summary);stamp(new Date());ready=true;
     if(!summary.length){setOptions([]);return}
     // El ranking no debe competir con la carga inicial de los indicadores,
     // especialmente si aún hay meses sin consolidar.
     detail("Cargando productos…");
     const previous=lastPanel.current;
     const result=previous?.key===key&&previous.until>Date.now()?previous:
      await loadSellOut({...query,parte:"productos",compacto:"1",base:query.desde,end:query.hasta},request,update,null,366)
       .then(rows=>{
        const panel={key,rows,until:Date.now()+90000};
        if(!ctrl.signal.aborted)lastPanel.current=panel;
        return panel;
       },error=>({error}));
     if(result.error)throw result.error;
     data=[...summary,...result.rows.filter(r=>!r.mon)];
    }else data=await loadSellOut(query,request,update,preview,366);
    ctrl.signal.throwIfAborted();
    save(data);setOptions(data.filter(r=>r.p==null));stamp(new Date());more(10);detail("");
   }catch(e){
    if(ctrl.signal.aborted)return;
    if(ready){detail("");detailFail("No se pudo cargar el detalle por marca y producto. Pulsa Actualizar para reintentar.")}
    else fail(e.message);
   }
  };
  const timer=setTimeout(load,150);
  return ()=>{clearTimeout(timer);ctrl.abort()};
 },[clientSlug,query,invalid,refreshKey]);
 const visiblePreview=preview.filter(r=>!r.closure||metric==="net");
 const series=useMemo(()=>(rows||[]).filter(r=>r.mon),[rows]),current=series.filter(r=>!r.p),previous=series.filter(r=>r.p);
 const sites=distinct(series.map(r=>r.site));
 const group=r=>bySite?point(r.site):["ALMACEN","WAO"].includes(r.site)?"Online · WAO":"Farmacias";
 const groups=distinct(series.map(group)).map(name=>({name,value:sum(current.filter(r=>group(r)===name),metric)}));
 const total=sum(current,metric),canPie=total>0&&groups.every(g=>g.value>=0&&g.value!=null);
 const now=months(query.desde,query.hasta),then=months(query.base,query.end);
 const evolution=Array.from({length:Math.max(now.length,then.length)},(_,i)=>({
  mes:[now[i],then[i]].filter(Boolean).join(" / "),
  Actual:now[i]?sum(current.filter(r=>r.mon===now[i]),metric):null,
  Referencia:then[i]?sum(previous.filter(r=>r.mon===then[i]),metric):null
 }));
 const dimensions=useMemo(()=>mode==="mon"?series:(rows||[]).filter(r=>r[mode]&&r.p!=null),[rows,series,mode]);
 const keys=mode==="mon"?now:distinct(dimensions.map(r=>r[mode]));
 function matrix(metric){return [["Punto de venta","Total","Referencia","Diferencia","Variación",...(mode==="mon"?keys.map(monthLabel):keys)],
 ...sites.map(site=>{
  const match=r=>!site||r.site===site;
  const a=sum(current.filter(match),metric),b=sum(previous.filter(match),metric);
  const buckets=new Map();
  for(const r of mode==="mon"?current:dimensions){
   if(r.p||!match(r))continue;
   if(!buckets.has(r[mode]))buckets.set(r[mode],[]);
   buckets.get(r[mode]).push(r);
  }
  return [point(site)||"Total",a,b,diff(a,b),a!=null&&b>0?diff(a,b)/b:null,...keys.map(k=>sum(buckets.get(k)||[],metric))];
 })]}
 const needle=searchText(search).trim();
 const ranked=useMemo(()=>(rows||[]).filter(r=>r.product&&!r.p&&r[metric]!=null&&(r.units||r.net||r.gross||metric==="cost")&&
  (!needle||searchText(r.product+" "+r.name).includes(needle))).sort((a,b)=>b[metric]-a[metric]),[rows,metric,needle]);
 const change=(k,v)=>set({...form,[k]:v,...(k==="lab"?{brand:[]}:{})});
 return <div className="fm-demo fm-demo-v2 fm-sell-out">
 <ReportPageHeader title="Sell out" period={period} updatedAt={updated}
  refreshing={!invalid&&!error&&!rows} onRefresh={()=>{force(String(Date.now()));refresh(new Date())}}/>
 <ReportFilterBar periodKey={form.period} periodOptions={periods} onPeriodChange={pickPeriod}
  pharmacies={locations} pharmacyIds={form.pharmacyIds}
  onPharmacyChange={v=>{shared({pharmacyIds:reconcilePharmacyIds(v,locations)});selectLabs([])}}
  alwaysShowDates customFrom={form.period==="custom"?form.customFrom:period.from}
  customTo={form.period==="custom"?form.customTo:period.to}
  onCustomFromChange={v=>dates(v,form.period==="custom"?form.customTo:period.to)}
  onCustomToChange={v=>dates(form.period==="custom"?form.customFrom:period.from,v)}/>
 <ReportFilterBar showPeriod={false} showPharmacies={false}>
  <div className="fm-unified-filter" data-report-filter={form.lab.length?"Laboratorios: "+form.lab.map(key=>items.find(item=>item.key===key)?.name||"Laboratorio seleccionado").join(", "):"Todos los laboratorios"}><span>Laboratorio</span>
   <LaboratoryPicker laboratories={items.filter(item=>!form.lab.includes(item.key))}
    loading={labs.loading} selected="" showAllOnFocus emptySelectionAsPlaceholder
    placeholder={form.lab.length?"Añadir laboratorio…":"Buscar laboratorio…"}
    ariaLabel="Seleccionar laboratorio de Sell out"
    onSelect={key=>selectLabs([...new Set([...form.lab,key])])}/>
   {labs.error&&<small role="alert">{labs.error}</small>}
   {form.lab.length>0&&<div className="sell-lab-tags">{form.lab.map(key=>{
    const name=items.find(item=>item.key===key)?.name||"Laboratorio seleccionado";
    return <button type="button" key={key} className="btn btn-secondary btn-sm" aria-label={"Quitar "+name}
     onClick={()=>selectLabs(form.lab.filter(k=>k!==key))}>{name} ×</button>;
   })}</div>}
  </div>
  {availableBrands&&<div className="fm-unified-filter" data-report-filter={form.brand.length?"Marcas: "+form.brand.join(", "):"Todas las marcas"}><span>Marca</span>
   <MultiSelectFilter label="Marca" placeholder="Todas las marcas" options={brandOptions} value={form.brand} onChange={v=>change("brand",v)}/></div>}
  <label className="fm-unified-filter"><span>Comparar con</span>
   <select value={form.compare} onChange={e=>set({...form,compare:e.target.value,base,end})}>
    <option value="prior">Mismo período del año anterior</option><option value="full">Año anterior completo</option><option value="custom">Personalizado</option>
   </select></label>
  {form.compare==="custom"&&<>
   <label className="fm-unified-filter"><span>Comparar desde</span><input type="date" value={base} onChange={e=>change("base",e.target.value)}/></label>
   <label className="fm-unified-filter"><span>Comparar hasta</span><input type="date" value={end} onChange={e=>change("end",e.target.value)}/></label>
  </>}
 </ReportFilterBar>
 {invalid||error?<p className="fm-inline-status" role="alert">{invalid||error}</p>:!rows?<><LoadingPanel kind="chart" label={"Consultando ventas y compras…"+progress}/>
 {visiblePreview.length>0&&<MonthlyPreview rows={visiblePreview} metric={metric}/>}</>:!series.length?<p className="fm-inline-status">Sin movimientos en los períodos seleccionados.</p>:<>
 {series.some(r=>r.gross==null)&&<p role="status" className="fm-inline-status">Faltan precios históricos. Los importes incompletos se muestran con un guion.</p>}
 {series.some(r=>r.net==null&&r.gross!=null)&&<p role="status" className="fm-inline-status">El guion en PVP con descuento indica que faltan datos para calcular el importe completo. Revisa los precios y descuentos de operación del período y la referencia.</p>}
 <div className="fm-demo-kpis">{[...tableMetrics,"cost"].map(k=>{
  const title=metrics[k];
  const a=sum(current,k),b=sum(previous,k);
  return <button key={k} type="button" title={descriptions[k]} className={"card fm-demo-kpi fm-kpi-link "+(metric===k?"fm-kpi-active":"")} aria-pressed={metric===k} onClick={()=>selectMetric(k)}>
   <span>{title}</span><KpiValue loading={false} label={title} value={fmt(a,k)}/>
   <small className="fm-kpi-caption">{fmt(diff(a,b),k)} · {growth(a,b)} · Ref. {fmt(b,k)}</small>
  </button>})}</div>
 <div className="fm-so-overview">
 <div className="fm-so-list-meta"><span>Referencia del {dateES(base)} al {dateES(end)}</span><span>Compras sin traspasos internos</span></div>
 <div className="fm-so-grid">
  <section className="card fm-so-family">
   <ReportExport name={"Evolución mensual · "+metrics[metric]} disabled={!evolution.length}
    data={()=>[["Mes actual",exportTitle("Actual · "+metrics[metric],metric),"Mes de referencia",exportTitle("Referencia · "+metrics[metric],metric)],
     ...evolution.map((d,i)=>[now[i]??"",d.Actual,then[i]??"",d.Referencia])]}/>
   <SalesCardHeading icon={TrendingUp} title={"Evolución mensual · "+metrics[metric]}/>
   <ResponsiveContainer width="100%" height={290}>
    <BarChart data={evolution} margin={{top:12,right:12,left:0,bottom:4}}>
     <CartesianGrid vertical={false} stroke="#e1ebe6"/>
     <XAxis dataKey="mes" tickFormatter={x=>monthLabel(x.split(" ")[0])} tick={{fontSize:11,fill:"#466257"}} tickLine={false} axisLine={false} minTickGap={14}/>
     <YAxis width={65} tick={{fontSize:11,fill:"#466257"}} axisLine={false} tickLine={false} tickFormatter={n=>n.toLocaleString("es-ES",{notation:"compact"})}/>
     <Tooltip formatter={v=>fmt(v,metric)} labelFormatter={x=>String(x).split(" / ").map(monthLabel).join(" / ")} cursor={{fill:"#f1f6f4"}}/>
     <Legend iconType="circle" iconSize={10} wrapperStyle={{fontSize:12,fontWeight:600,paddingTop:10}}/>
     <Bar dataKey="Actual" fill="#08765a" maxBarSize={48} radius={[4,4,0,0]}/>
     <Bar dataKey="Referencia" fill="#34559a" maxBarSize={48} radius={[4,4,0,0]}/>
    </BarChart>
   </ResponsiveContainer>
  </section>
  <section className="card fm-so-pharmacies">
   <ReportExport name={"Distribución por "+(bySite?"punto de venta":"canal")+" · "+metrics[metric]} disabled={!groups.length}
    data={()=>[[bySite?"Punto de venta":"Canal",exportTitle(metrics[metric],metric),"Peso (%)"],
     ...groups.map(g=>[g.name,g.value,canPie?Number((100*g.value/total).toFixed(2)):null])]}/>
   <SalesCardHeading icon={PieIcon} title={"Distribución · "+metrics[metric]}/>
   <div className="fm-so-controls"><Segments label="Distribución" value={bySite} options={[[false,"Canales"],[true,"Puntos de venta"]]} onChange={split}/></div>
   {canPie&&<ResponsiveContainer width="100%" height={154}><PieChart>
    <Pie data={groups} dataKey="value" innerRadius={45} outerRadius={71}>{groups.map((g,i)=><Cell key={g.name} fill={colors[i%colors.length]}/>)}</Pie>
    <Tooltip formatter={v=>fmt(v,metric)}/>
   </PieChart></ResponsiveContainer>}
   {groups.map((g,i)=><div className="fm-so-site-name" key={g.name}>
    <span><i className="sell-swatch" style={{background:colors[i%colors.length]}}/>{g.name}</span>
    <strong>{fmt(g.value,metric)}</strong>{canPie&&<span>{pct(g.value/total)}</span>}
   </div>)}
  </section>
 </div>
 <section className="card fm-so-family">
  <SalesCardHeading icon={BarChart3} title="Desglose por punto de venta"/>
  <div className="fm-so-controls">
   <Segments label="Desglose" options={[["mon","Por mes"],["lab","Por laboratorio"],...(availableBrands?[["brand","Por marca"]]:[])]} value={mode} onChange={view}/>
  </div>
  {mode==="mon"&&<div className="fm-so-list-meta">
   <span>{now.length===1?"El período seleccionado incluye un solo mes.":now.length+" meses · "+monthLabel(now[0])+" – "+monthLabel(now.at(-1))}</span>
   <div className="fm-period-shortcuts" role="group" aria-label="Períodos del desglose">{[["12","Últimos 12 meses"],["last_year","Año pasado"],["this_year","Este año"]].map(([key,title])=>
    <button type="button" aria-pressed={form.period===key} className={"fm-period-shortcut "+(form.period===key?"is-selected":"")} key={key} onClick={()=>pickPeriod(key)}>{title}</button>)}</div>
  </div>}
  {mode!=="mon"&&(detailStatus||detailError)?<p className="fm-inline-status" role="status">{detailStatus||detailError}</p>:tableMetrics.map(k=>{
   const table=matrix(k);
   return <div key={mode+k} className="sell-matrix">
    <h3 title={descriptions[k]}>{metrics[k]}</h3>
    <ListTable showExport={false} exportFileName={"Sell Out · "+metrics[k]} rows={table.slice(1)} columns={breakdown(table[0],k)}
     rowKey={r=>r[0]} label={"puntos de venta · "+metrics[k]} tableClass="sell-breakdown" initialPageSize={25}
     summaryRow={totals} emptyText="No hay puntos de venta con estos filtros."/>
   </div>;
  })}
 </section>
 <section className="card fm-so-family">
  <ReportExport name={"Productos · "+metrics[metric]} disabled={!!detailStatus||!!detailError||!ranked.length}
   data={()=>[["CN","Producto",exportTitle(metrics[metric],metric)],
    ...ranked.map(r=>[r.product,r.name,r[metric]])]}/>
  <SalesCardHeading icon={Package} title={"Productos · "+metrics[metric]}/>
  {detailStatus||detailError?<p className="fm-inline-status" role="status">{detailStatus||detailError}</p>:<>
  <div className="fm-so-controls">
   <label className="fm-so-search"><Search size={16}/><input type="search" aria-label="Buscar producto por CN o nombre" placeholder="Buscar por CN o nombre…" value={search} onChange={e=>{find(e.target.value);more(10)}}/></label>
   <Segments label="Productos visibles" options={[[10,"Top 10"],[25,"Top 25"],[50,"Top 50"],...(limit>50?[[limit,"Top "+limit]]:[])]} value={limit} onChange={more}/>
  </div>
  <div className="fm-so-list-meta"><span>{Math.min(limit,ranked.length)} de {integer(ranked.length)} productos</span></div>
  <div className="fm-so-rank-scroll" tabIndex={0} role="region" aria-label="Clasificación de productos">
   {ranked.slice(0,limit).map((r,i)=><div className="fm-so-rank-row" key={r.product}>
    <span className="fm-so-rank-index">{i+1}</span><div className="fm-so-rank-main">
     <div className="fm-so-rank-label"><span className="fm-so-family-name" title={r.name}>{r.name||"Sin nombre"} · {r.product}</span><strong>{fmt(r[metric],metric)}</strong></div>
     <div className="fm-so-track"><div style={{width:Math.max(0,r[metric])/Math.max(0.001,ranked[0][metric])*100+"%"}}/></div>
    </div>
   </div>)}
   {!ranked.length&&<p className="fm-so-status">No hay productos que coincidan con la búsqueda.</p>}
  </div>
  {ranked.length>limit&&<button type="button" className="btn btn-secondary btn-sm" onClick={()=>more(limit+50)}>Ver más productos</button>}
  </>}
 </section>
 </div>
 </>}
 </div>;
}
