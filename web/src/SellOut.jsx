import React,{useEffect,useState,useMemo} from "react";
import {ResponsiveContainer,BarChart,Bar,Legend,XAxis,YAxis,Tooltip,PieChart,Pie,Cell} from "recharts";
import {MultiSelectFilter} from "./MultiSelectFilter.jsx";
import {ReportExport} from "./ReportExport.jsx";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {LoadingPanel,KpiValue} from "./LoadingState.jsx";
import {TrendingUp,PieChart as PieIcon,Package,BarChart3} from "lucide-react";
import SalesCardHeading from "./SalesCardHeading.jsx";
import "./moduleDemo.css";
import "./salesOverview.css";
const periods=SALES_PERIODS.filter(([id])=>!["all","60"].includes(id));
import "./sellOut.css";
import {loadSellOut} from "./sellOutPeriods.js";

const metrics={net:"PVP con descuento",units:"Unidades",gross:"PVP sin descuento",cost:"Compras externas"};
const fmt=(n,k)=>n==null?"—":n.toLocaleString("es-ES",k==="units"?{maximumFractionDigits:2}:{style:"currency",currency:"EUR"});
const pct=n=>n==null?"—":n.toLocaleString("es-ES",{style:"percent",maximumFractionDigits:1});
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

export default function SellOut({clientSlug,pharmacies=[],warehouses=[]}){
 const locations=[...pharmacies,...warehouses.filter(w=>w.active!==false&&[w.sourceCode,w.databaseCode].includes("ALMACEN")).map(w=>({...w,name:"WAO · Online"}))];
 const [form,set]=useState(()=>{
  const shared=readSharedReportFilters(clientSlug,new Set(periods.map(([key])=>key)));
  return {period:"this_month",customFrom:"",customTo:"",...shared,pharmacyIds:reconcilePharmacyIds(shared.pharmacyIds,locations),lab:[],brand:[],compare:"prior"};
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
 const [progress,showProgress]=useState("");
 const [options,setOptions]=useState([]);
 const [rows,save]=useState(null),[error,fail]=useState("");
 const [metric,choose]=useState("net"),[mode,view]=useState("mon"),[bySite,split]=useState(false);
 const [search,find]=useState(""),[limit,more]=useState(10);
 useEffect(()=>{
  if(invalid)return;
  const ctrl=new AbortController();
  save(null);fail("");showProgress("");
  const request=async part=>{
   const params=new URLSearchParams();
   Object.entries(part).forEach(([k,v])=>[v].flat().forEach(x=>params.append(k,x)));
   const r=await fetch("/api/analytics/ventas/sell-out?"+params,{headers:{"X-Farmetrica-Cliente":clientSlug},cache:"no-store",signal:ctrl.signal});
   const data=await r.json().catch(()=>null);
   if(!r.ok||!Array.isArray(data))throw Error(data?.error||"No se pudo cargar el informe. Prueba con un período más corto.");
   return data;
  };
  const timer=setTimeout(()=>loadSellOut(query,request,(i,n)=>{
   if(!ctrl.signal.aborted&&n>1)showProgress(" · Tramo "+i+" de "+n);
  })
   .then(data=>{if(!ctrl.signal.aborted){save(data);setOptions(data.filter(r=>r.p==null));stamp(new Date());more(10)}}).catch(e=>{if(!ctrl.signal.aborted)fail(e.message)}),250);
  return ()=>{clearTimeout(timer);ctrl.abort()};
 },[clientSlug,query,invalid]);

 const series=(rows||[]).filter(r=>r.mon),current=series.filter(r=>!r.p),previous=series.filter(r=>r.p);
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
 const brands=(rows||[]).filter(r=>r.brand&&r.p!=null);
 const keys=mode==="mon"?now:distinct(brands.map(r=>r.brand));
 const table=[["Punto de venta","Total","Referencia","Diferencia","Variación",...keys],
 ...[...sites,null].map(site=>{
  const match=r=>!site||r.site===site;
  const a=sum(current.filter(match),metric),b=sum(previous.filter(match),metric);
  const buckets=new Map();
  for(const r of mode==="mon"?current:brands){
   if(r.p||!match(r))continue;
   if(!buckets.has(r[mode]))buckets.set(r[mode],[]);
   buckets.get(r[mode]).push(r);
  }
  return [point(site)||"Total",a,b,diff(a,b),growth(a,b),...keys.map(k=>sum(buckets.get(k)||[],metric))];
 })];
 const ranked=(rows||[]).filter(r=>r.product&&!r.p&&r[metric]!=null&&(r.units||r.net||r.gross||metric==="cost")&&
  (r.product+" "+r.name).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>b[metric]-a[metric]);
 const change=(k,v)=>set({...form,[k]:v,...(k==="lab"?{brand:[]}:{})});
 return <div className="fm-demo fm-demo-v2 fm-sell-out">
 <ReportPageHeader title="Sell out" period={period} updatedAt={updated}
  refreshing={!invalid&&!error&&!rows} onRefresh={()=>refresh(new Date())}/>
 <ReportFilterBar periodKey={form.period} periodOptions={periods} onPeriodChange={pickPeriod}
  pharmacies={locations} pharmacyIds={form.pharmacyIds}
  onPharmacyChange={v=>shared({pharmacyIds:reconcilePharmacyIds(v,locations)})}
  alwaysShowDates customFrom={form.period==="custom"?form.customFrom:period.from}
  customTo={form.period==="custom"?form.customTo:period.to}
  onCustomFromChange={v=>dates(v,form.period==="custom"?form.customTo:period.to)}
  onCustomToChange={v=>dates(form.period==="custom"?form.customFrom:period.from,v)}/>
 <ReportFilterBar showPeriod={false} showPharmacies={false}>
  <div className="fm-unified-filter"><span>Laboratorio</span>
   <MultiSelectFilter label="Laboratorio" placeholder="Todos los laboratorios" options={distinct([...form.lab,...options.map(r=>r.lab)])} value={form.lab} onChange={v=>change("lab",v)}/></div>
  <div className="fm-unified-filter"><span>Marca</span>
   <MultiSelectFilter label="Marca" placeholder="Todas las marcas" options={distinct([...form.brand,...options.filter(r=>!form.lab.length||form.lab.includes(r.lab)).map(r=>r.brand)])} value={form.brand} onChange={v=>change("brand",v)}/></div>
  <label className="fm-unified-filter"><span>Comparar con</span>
   <select value={form.compare} onChange={e=>set({...form,compare:e.target.value,base,end})}>
    <option value="prior">Mismo período del año anterior</option><option value="full">Año anterior completo</option><option value="custom">Personalizado</option>
   </select></label>
  {form.compare==="custom"&&<>
   <label className="fm-unified-filter"><span>Comparar desde</span><input type="date" value={base} onChange={e=>change("base",e.target.value)}/></label>
   <label className="fm-unified-filter"><span>Comparar hasta</span><input type="date" value={end} onChange={e=>change("end",e.target.value)}/></label>
  </>}
 </ReportFilterBar>
 {invalid||error?<p className="fm-inline-status" role="alert">{invalid||error}</p>:!rows?<LoadingPanel kind="chart" label={"Consultando ventas y compras…"+progress}/>:!series.length?<p className="fm-inline-status">Sin movimientos en los períodos seleccionados.</p>:<>
 <div className="fm-demo-kpis">{Object.entries(metrics).map(([k,title])=>{
  const a=sum(current,k),b=sum(previous,k);
  return <button key={k} type="button" className={"card fm-demo-kpi fm-kpi-link "+(metric===k?"fm-kpi-active":"")} aria-pressed={metric===k} onClick={()=>choose(k)}>
   <span>{title}</span><KpiValue loading={false} label={title} value={fmt(a,k)}/>
   <small className="fm-kpi-caption">{fmt(diff(a,b),k)} · {growth(a,b)} · Ref. {fmt(b,k)}</small>
  </button>})}</div>
 <small>Referencia del {base.split("-").reverse().join("/")} al {end.split("-").reverse().join("/")}. Compras sin traspasos internos.</small>
 <div className="so-grid"><section className="card fm-so-family"><SalesCardHeading icon={TrendingUp} title={"Evolución mensual · "+metrics[metric]}/>

 <ResponsiveContainer width="100%" height={235}><BarChart data={evolution}><XAxis dataKey="mes" tickFormatter={x=>x.split(" ")[0]} fontSize={11}/><YAxis width={70} tickFormatter={n=>n.toLocaleString("es-ES",{notation:"compact"})}/><Tooltip formatter={v=>fmt(v,metric)}/><Legend/><Bar dataKey="Actual" fill={colors[0]}/><Bar dataKey="Referencia" fill="#bccbd4"/></BarChart></ResponsiveContainer></section>
 <section className="card fm-so-family"><SalesCardHeading icon={PieIcon} title={"Distribución · "+metrics[metric]}/><button className="btn btn-secondary" onClick={()=>split(!bySite)}>{bySite?"Ver canales":"Ver puntos de venta"}</button>
 {canPie&&<ResponsiveContainer width="100%" height={152}><PieChart><Pie data={groups} dataKey="value" innerRadius={42} outerRadius={70}>{groups.map((g,i)=><Cell key={g.name} fill={colors[i%colors.length]}/>)}</Pie><Tooltip formatter={v=>fmt(v,metric)}/></PieChart></ResponsiveContainer>}
 {groups.map((g,i)=><div key={g.name}><b style={{color:colors[i%colors.length]}}>● {g.name}</b>　{fmt(g.value,metric)}　{canPie?pct(g.value/total):""}</div>)}</section></div>
 <section className="card fm-so-family"><div className="so-row"><SalesCardHeading icon={BarChart3} title={metrics[metric]+" por punto de venta"}/>
 <select value={mode} onChange={e=>view(e.target.value)} aria-label="Desglose"><option value="mon">Por mes</option><option value="brand">Por marca</option></select>
 <ReportExport name={"Sell out "+metrics[metric]} data={()=>table}/></div>
 <div className="so-scroll"><table><thead><tr>{table[0].map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{table.slice(1).map(([label,...cells])=><tr key={label}><th>{label}</th>{cells.map((v,i)=><td key={i}>{i===3?v:fmt(v,metric)}</td>)}</tr>)}</tbody></table></div></section>
 <section className="card fm-so-family"><div className="so-row"><SalesCardHeading icon={Package} title={"Productos · "+metrics[metric]}/><input type="search" placeholder="Buscar por CN o nombre" value={search} onChange={e=>{find(e.target.value);more(10)}}/>
 <ReportExport name="Productos Sell out" data={()=>[["CN","Producto",...Object.values(metrics)],...ranked.map(r=>[r.product,r.name,...Object.keys(metrics).map(k=>r[k])])]}/></div>
 {ranked.slice(0,limit).map((r,i)=><div className="so-rank" key={r.product}><span>{i+1}. {r.product} · {r.name}</span><b>{fmt(r[metric],metric)}</b><i style={{width:Math.max(0,r[metric])/Math.max(1,ranked[0][metric])*100+"%"}}/></div>)}
 {limit<ranked.length&&<button className="btn btn-secondary" onClick={()=>more(limit+50)}>Ver más de {ranked.length} productos</button>}</section>
 </>}
 </div>;
}

