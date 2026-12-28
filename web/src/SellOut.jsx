import React,{useEffect,useState} from "react";
import {ResponsiveContainer,BarChart,Bar,XAxis,YAxis,Tooltip,PieChart,Pie,Cell} from "recharts";
import {MultiSelectFilter} from "./MultiSelectFilter.jsx";
import {ReportExport} from "./ReportExport.jsx";
import "./sellOut.css";

const metrics={net:"PVP con descuento",units:"Unidades",gross:"PVP sin descuento",cost:"Compras externas"};
const fmt=(n,k)=>n==null?"—":n.toLocaleString("es-ES",k==="units"?{maximumFractionDigits:2}:{style:"currency",currency:"EUR"});
const pct=n=>n==null?"—":n.toLocaleString("es-ES",{style:"percent",maximumFractionDigits:1});
const sum=(rows,k)=>rows.some(r=>r[k]==null)?null:rows.reduce((a,r)=>a+r[k],0);
const diff=(a,b)=>a==null||b==null?null:Math.round((a-b)*100)/100;
const growth=(a,b)=>b>0&&a!=null?pct(diff(a,b)/b):"—";
const distinct=values=>[...new Set(values)].sort((a,b)=>a.localeCompare(b,"es"));
const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Madrid"}).format(new Date());
const year=Number(today.slice(0,4));
function prior(d){
 const x=new Date(d+"T00:00:00Z");
 x.setUTCFullYear(x.getUTCFullYear()-1);
 if(d.endsWith("02-29"))x.setUTCDate(0);
 return x.toISOString().slice(0,10);
}
function preset(kind){
 let desde=year+"-01-01",hasta=today;
 if(kind==="12"){
  const date=new Date(prior(today));
  date.setUTCDate(date.getUTCDate()+1);
  desde=date.toISOString().slice(0,10);
 }
 if(kind==="last"){desde=(year-1)+"-01-01";hasta=(year-1)+"-12-31"}
 return {desde,hasta,base:prior(desde),end:kind==="full"?(year-1)+"-12-31":prior(hasta),lab:[],brand:[]};
}
function months(a,b){
 const result=[];
 for(let d=new Date(a.slice(0,7)+"-01");d.toISOString().slice(0,10)<=b;d.setUTCMonth(d.getUTCMonth()+1))
  result.push(d.toISOString().slice(0,7));
 return result;
}
const point=s=>s==="ALMACEN"?"WAO":s;
const colors=["#087960","#e3a035","#366dad","#8858a8","#bd5164","#55848c"];

export default function SellOut({clientSlug}){
 const [form,set]=useState(()=>preset("ytd")),[query,apply]=useState(form);
 const [rows,save]=useState(null),[error,fail]=useState("");
 const [metric,choose]=useState("net"),[mode,view]=useState("mon"),[bySite,split]=useState(false);
 const [search,find]=useState(""),[limit,more]=useState(10);
 useEffect(()=>{
  const ctrl=new AbortController(),params=new URLSearchParams();
  Object.entries(query).forEach(([k,v])=>[v].flat().forEach(x=>params.append(k,x)));
  save(null);fail("");
  fetch("/api/analytics/ventas/sell-out?"+params,{headers:{"X-Farmetrica-Cliente":clientSlug},cache:"no-store",signal:ctrl.signal})
   .then(async r=>{const data=await r.json().catch(()=>null);if(!r.ok||!Array.isArray(data))throw Error(data?.error||"No se pudo cargar el informe. Prueba con un período más corto.");return data})
   .then(data=>{if(!ctrl.signal.aborted)save(data)}).catch(e=>{if(!ctrl.signal.aborted)fail(e.message)});
  return ()=>ctrl.abort();
 },[clientSlug,query]);
 const options=(rows||[]).filter(r=>r.p==null);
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
 return <div className="so-report">
 <h2>Sell out · Ventas al cliente final</h2>
 <form onSubmit={e=>{e.preventDefault();apply({...form});more(10);find("")}}>
 <div className="so-row">{Object.entries({ytd:"Acumulado "+year,"12":"Últimos 12 meses",last:"Total "+(year-1),full:year+" frente a todo "+(year-1)}).map(([id,label])=>
 <button type="button" key={id} onClick={()=>set({...preset(id),lab:form.lab,brand:form.brand})}>{label}</button>)}</div>
 <div className="so-row">{Object.entries({desde:"Desde",hasta:"Hasta",base:"Comparar desde",end:"Comparar hasta"}).map(([k,label])=>
 <label key={k}>{label}<input type="date" required value={form[k]} min={k==="hasta"?form.desde:k==="end"?form.base:undefined} onChange={e=>change(k,e.target.value)}/></label>)}
 <MultiSelectFilter label="Laboratorio" options={distinct(options.map(r=>r.lab))} value={form.lab} onChange={v=>change("lab",v)}/>
 <MultiSelectFilter label="Marca" options={distinct(options.filter(r=>!form.lab.length||form.lab.includes(r.lab)).map(r=>r.brand))} value={form.brand} onChange={v=>change("brand",v)}/>
 <button className="so-active">Aplicar filtros</button></div></form>
 {error?<p role="alert">{error}</p>:!rows?<p role="status">Consultando ventas y compras…</p>:!series.length?<p>Sin movimientos en los períodos seleccionados.</p>:<>
 <p>{query.desde} — {query.hasta} · Referencia {query.base} — {query.end} · {query.lab.join(", ")||"Todos los laboratorios"} · {query.brand.join(", ")||"Todas las marcas"}</p>
 <div className="so-row">{Object.entries(metrics).map(([k,title])=>{
 const a=sum(current,k),b=sum(previous,k);
 return <button key={k} className={metric===k?"so-active":""} onClick={()=>choose(k)}>{title}<strong>{fmt(a,k)}</strong>
 {fmt(diff(a,b),k)} · {growth(a,b)}<br/>Ref. {fmt(b,k)}</button>})}</div>
 <small>Selecciona un indicador para cambiar los gráficos y las tablas. Las compras son recepciones sin traspasos internos. El guion indica datos incompletos o variación sin base positiva.</small>
 <div className="so-grid"><section><h3>Evolución mensual · {metrics[metric]}</h3>
 <p>🟢 Actual　⚪ Referencia · Meses por orden en cada período</p>
 <ResponsiveContainer width="100%" height={235}><BarChart data={evolution}><XAxis dataKey="mes" tickFormatter={x=>x.split(" ")[0]} fontSize={11}/><YAxis width={70} tickFormatter={n=>n.toLocaleString("es-ES",{notation:"compact"})}/><Tooltip formatter={v=>fmt(v,metric)}/><Bar dataKey="Actual" fill={colors[0]}/><Bar dataKey="Referencia" fill="#bccbd4"/></BarChart></ResponsiveContainer></section>
 <section><h3>Distribución · {metrics[metric]}</h3><button onClick={()=>split(!bySite)}>{bySite?"Ver canales":"Ver puntos de venta"}</button>
 {canPie&&<ResponsiveContainer width="100%" height={152}><PieChart><Pie data={groups} dataKey="value" innerRadius={42} outerRadius={70}>{groups.map((g,i)=><Cell key={g.name} fill={colors[i%colors.length]}/>)}</Pie><Tooltip formatter={v=>fmt(v,metric)}/></PieChart></ResponsiveContainer>}
 {groups.map((g,i)=><div key={g.name}><b style={{color:colors[i%colors.length]}}>● {g.name}</b>　{fmt(g.value,metric)}　{canPie?pct(g.value/total):""}</div>)}</section></div>
 <section><div className="so-row"><h3>{metrics[metric]} por punto de venta</h3>
 <select value={mode} onChange={e=>view(e.target.value)} aria-label="Desglose"><option value="mon">Por mes</option><option value="brand">Por marca</option></select>
 <ReportExport name={"Sell out "+metrics[metric]} data={()=>table}/></div>
 <div className="so-scroll"><table><thead><tr>{table[0].map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{table.slice(1).map(([label,...cells])=><tr key={label}><th>{label}</th>{cells.map((v,i)=><td key={i}>{i===3?v:fmt(v,metric)}</td>)}</tr>)}</tbody></table></div></section>
 <section><div className="so-row"><h3>Productos · {metrics[metric]}</h3><input type="search" placeholder="Buscar por CN o nombre" value={search} onChange={e=>{find(e.target.value);more(10)}}/>
 <ReportExport name="Productos Sell out" data={()=>[["CN","Producto",...Object.values(metrics)],...ranked.map(r=>[r.product,r.name,...Object.keys(metrics).map(k=>r[k])])]}/></div>
 {ranked.slice(0,limit).map((r,i)=><div className="so-rank" key={r.product}><span>{i+1}. {r.product} · {r.name}</span><b>{fmt(r[metric],metric)}</b><i style={{width:Math.max(0,r[metric])/Math.max(1,ranked[0][metric])*100+"%"}}/></div>)}
 {limit<ranked.length&&<button onClick={()=>more(limit+50)}>Ver más de {ranked.length} productos</button>}</section>
 </>}
 </div>;
}
