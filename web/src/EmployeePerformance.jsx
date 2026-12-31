import React,{useState,useMemo} from "react";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {useSalesOverviewData} from "./SalesOverview.jsx";
import {KpiValue} from "./LoadingState.jsx";
import ListTable from "./ListTable.jsx";
import {euro,decimal,integer,percentage} from "./localeES.js";
import EmployeeReview from "./EmployeeReview.jsx";
import {difference,segmentReport,segmentComparisons,employeeTotals,employeeKey,categoryMatrix,categoryRanks,employeeEvolution,previousYear,summary,growth,compareEmployees,categoryLinkWarning,scopedEmployeeRecords,employeeGroupOptions,filterEmployeeRecords,reportCategoryComparison,employeeBenchmarks,employeeBenchmarkSummary,categoryMatrixSummary,employeeSegmentSummary} from "./employeePerformance.js";
import {LineChart,Line,BarChart,Bar,XAxis,YAxis,Tooltip,Legend,CartesianGrid,ResponsiveContainer} from "recharts";
import {ReportExport} from "./ReportExport.jsx";
import {Users,TrendingUp,Layers3,Table2,Receipt} from "lucide-react";
import SalesCardHeading from "./SalesCardHeading.jsx";
import {MultiSelectFilter} from "./MultiSelectFilter.jsx";
import "./employeePerformance.css";
import "./moduleDemo.css";
import "./salesOverview.css";

const periods=SALES_PERIODS.filter(([key])=>!["all","60"].includes(key));
periods.splice(periods.findIndex(([key])=>key==="custom"),0,["first_semester","Primer semestre (año actual)"],["second_semester","Segundo semestre (año actual)"]);
const metric=(key,label,format)=>({key,label,value:r=>r[key],
 render:r=>r[key]==null?"—":format(r[key]),align:"center"});
const indicators=[
 metric("sales","PVP con descuento",euro),metric("tickets","Tickets",integer),
 metric("average","Ticket medio",euro),metric("units","Unidades",decimal),
 metric("unitsPerTicket","Unidades por ticket",decimal)
];
const columns=[
 {key:"name",label:"Empleado",value:r=>r.name},
 {key:"pharmacy",label:"Farmacia",value:r=>r.pharmacy},
 ...indicators,metric("share","% de la farmacia",percentage)
];

const identityColumns=columns.slice(0,2);
const rankColors={1:"#a6cf8e",2:"#f6bc78",3:"#ffeb9d"};
const ready=r=>r.status==="ready";
const emptyRows=[];
const recordsOf=r=>r.data?.rows||emptyRows;
const sign=(value,format)=>value==null?"—":(value>0?"+":"")+format(value);
const changeMetric=(key,label,format)=>({...metric(key,label,format),render:r=>sign(r[key],format)});
function QueryStatus({result,label}){
 return result.status==="error"?<p className="fm-so-error" role="alert">{result.error}</p>:
  <p className="fm-so-status" role="status">{result.message||label}</p>;
}
function comparisonColumns(showReferences=false){
 return [...identityColumns,
  {...metric("salesPrior","PVP año anterior",euro),group:"Año anterior"},
  {...metric("ticketsPrior","Operaciones año anterior",integer),group:"Año anterior"},
  {...metric("averagePrior","Ticket medio año anterior",euro),group:"Año anterior"},
  {...metric("unitsPerTicketPrior","Unidades por ticket año anterior",decimal),group:"Año anterior"},
  {...metric("sales","PVP actual",euro),group:"Período seleccionado"},
  {...metric("tickets","Operaciones actuales",integer),group:"Período seleccionado"},
  {...metric("average","Ticket medio actual",euro),group:"Período seleccionado"},
  {...changeMetric("salesGrowth","Ventas (%)",percentage),group:"Variación"},
  {...changeMetric("ticketsChange","Operaciones (n.º)",integer),group:"Variación"},
  {...changeMetric("ticketsGrowth","Operaciones (%)",percentage),group:"Variación"},
  {...changeMetric("averageChange","Ticket medio (€)",euro),group:"Variación"},
  {...changeMetric("averageGrowth","Ticket medio (%)",percentage),group:"Variación"},
  ...indicators.slice(3),metric("share","% de la farmacia",percentage),
  ...(showReferences?[
   {...metric("pharmacyAverage","Ticket medio farmacia",euro),group:"Referencias · actual"},
   {...metric("groupAverage","Ticket medio conjunto",euro),group:"Referencias · actual"},
   {...metric("pharmacyTickets","Tickets farmacia",integer),group:"Referencias · actual"},
   {...metric("pharmacyAveragePrior","Ticket medio farmacia",euro),exportLabel:"Ticket medio farmacia año anterior",group:"Referencias · año anterior"},
   {...metric("groupAveragePrior","Ticket medio conjunto",euro),exportLabel:"Ticket medio conjunto año anterior",group:"Referencias · año anterior"},
   {...metric("pharmacyTicketsPrior","Tickets farmacia",integer),exportLabel:"Tickets farmacia año anterior",group:"Referencias · año anterior"}
  ]:[])];
}
function Evolution({currentRecords,priorRecords,period,children,segmentLabel="Consolidado"}){
 const [evolutionMetric,setEvolutionMetric]=useState("average");
 const measures={average:["Ticket medio",euro],sales:["PVP con descuento",euro],tickets:["Operaciones",integer],growth:["Crecimiento de ventas",percentage]};
 const [chartTitle,chartFormat]=measures[evolutionMetric];
 const trend=evolutionMetric==="growth";
 const evolution=employeeEvolution(currentRecords,priorRecords,period,null,trend?"sales":evolutionMetric)
  .map(r=>({...r,variation:growth(r.current,r.previous)}));
 const Chart=trend?LineChart:BarChart;
 const columnTitle=trend?"PVP con descuento":chartTitle;

 return <section className="card fm-so-family">
   <ReportExport name={"Evolución mensual · "+chartTitle+" · "+segmentLabel} disabled={!evolution.some(r=>r.current!=null||r.previous!=null)} data={()=>[
    ["Mes actual","Mes año anterior",columnTitle+" actual",columnTitle+" año anterior","Variación (%)"],
    ...evolution.map(r=>[r.month,r.priorMonth,r.current,r.previous,growth(r.current,r.previous)])]}/>
   <SalesCardHeading icon={TrendingUp} title={"Evolución mensual · "+chartTitle+" · "+segmentLabel}/>
   {children&&<div className="fm-so-segment" role="group" aria-label="Segmento de evolución">{children}</div>}
   <div className="fm-so-controls"><div className="fm-so-segment" role="group" aria-label="Indicador de evolución">
    {Object.entries(measures).map(([id,[label]])=><button type="button" key={id} aria-pressed={evolutionMetric===id}
      className={evolutionMetric===id?"is-active":""} onClick={()=>setEvolutionMetric(id)}>{label}</button>)}
   </div></div>
   <ResponsiveContainer width="100%" height={290}>
    <Chart data={evolution} margin={{top:12,right:16,bottom:8,left:12}}>
     <CartesianGrid vertical={false} stroke="#e1ebe6"/>
     <XAxis dataKey="label" minTickGap={12} tick={{fontSize:11}}/><YAxis tickFormatter={v=>trend?percentage(v):v.toLocaleString("es-ES",{notation:"compact"})} width={65}/>
     <Tooltip formatter={v=>chartFormat(v)} cursor={{fill:"#f1f6f4"}}/>
     <Legend iconType="circle" iconSize={10}/>
     {trend?<Line dataKey="variation" name="Crecimiento interanual" stroke="#08765a" strokeWidth={3}/>:<Bar dataKey="current" name="Período seleccionado" fill="#08765a" maxBarSize={48} radius={[4,4,0,0]}/>}
     {!trend&&<Bar dataKey="previous" name="Año anterior" fill="#34559a" maxBarSize={48} radius={[4,4,0,0]}/>}
    </Chart>
   </ResponsiveContainer>
  </section>;
}
function TicketMeanCards({totals,priorTotals,priorReady,priorLoading,detail,priorDetail,groupsCurrent,groupsPrior,clientSlug}){
 const rows=[
  {name:"Consolidado",current:totals,prior:priorReady?priorTotals:null,loading:false,priorLoading},
  {name:"Farmacia · Medicación",current:groupsCurrent?.MEDICACION,prior:groupsPrior?.MEDICACION,loading:detail.status==="loading",priorLoading:priorDetail.status==="loading"},
  {name:clientSlug==="ampedia"?"Ampedia · Parafarmacia":"Parafarmacia",current:groupsCurrent?.PARAFARMACIA,prior:groupsPrior?.PARAFARMACIA,loading:detail.status==="loading",priorLoading:priorDetail.status==="loading"}
 ];
 const formatted=value=>value==null?"—":euro(value);
 return <section className="card fm-so-family">
  <ReportExport name="Ticket medio por segmento" disabled={!rows.some(r=>r.current?.average!=null)} data={()=>[
   ["Ticket medio","Período seleccionado (€)","Año anterior (€)","Variación (%)","Ventas actuales (€)","Tickets actuales","Ventas año anterior (€)","Tickets año anterior"],
   ...rows.map(r=>[r.name,r.current?.average??null,r.prior?.average??null,growth(r.current?.average,r.prior?.average),r.current?.sales??null,r.current?.tickets??null,r.prior?.sales??null,r.prior?.tickets??null])
  ]}/>
  <SalesCardHeading icon={Receipt} title="Ticket medio · Media global"/>
  <div className="fm-employee-ticket-grid">
   {rows.map((r,index)=><div key={r.name} className={"fm-employee-ticket-kpi"+(index===2?" fm-employee-ticket-para":"")}>
    <span>{r.name}</span>
    <KpiValue loading={r.loading} label={"Ticket medio "+r.name} value={formatted(r.current?.average)}/>
    <small>Año anterior: {r.priorLoading?"Consultando…":formatted(r.prior?.average)}{r.current?.average!=null&&r.prior?.average>0?" · "+sign(growth(r.current.average,r.prior.average),percentage):""}</small>
    {!r.loading&&!r.priorLoading&&<small>Ventas {sign(growth(r.current?.sales,r.prior?.sales),percentage)} · Operaciones {sign(difference(r.current?.tickets,r.prior?.tickets),integer)}</small>}
   </div>)}
  </div>
  {(detail.status==="error"||priorDetail.status==="error")&&<p role="status" className="fm-inline-status">No se han podido consultar los segmentos de algún período.</p>}
  {(groupsCurrent?.unclassified||groupsPrior?.unclassified)&&<small className="fm-employee-scope-note">Hay operaciones con productos sin segmento definido. Sus importes permanecen en el consolidado, pero no se atribuyen a medicación ni parafarmacia.</small>}
  <small className="fm-employee-scope-note">Los tickets mixtos cuentan una vez en cada segmento que contienen y una sola vez en el consolidado.</small>
 </section>;
}
function PendingTableHeading({icon,title,name=title}){
 return <div className="fm-employee-export-heading"><SalesCardHeading icon={icon} title={title}/>
  <ReportExport name={name} kind="table" visualTable disabled data={()=>[]}/></div>;
}
function CategoryMatrix({matrix,groups,keys,rankingKeys,matrixMetric,setMatrixMetric,periodControls,result}){
 const metrics={sales:["Ventas",euro,"€"],average:["Ticket medio",euro,"€"],tickets:["Tickets",integer,"tickets"]};
 const [metricLabel,metricFormat,metricUnit]=metrics[matrixMetric];
 const {families,rows}=matrix;
 const visible=groups.filter(f=>families.includes(f));
 const cohort=filterEmployeeRecords(rows,keys);
 const ranks=useMemo(()=>categoryRanks(filterEmployeeRecords(rows,rankingKeys),families,matrixMetric),[rows,rankingKeys,families,matrixMetric]);
 const cols=[...identityColumns,...visible.map(f=>{
  const rank=r=>ranks.get(f)?.get(employeeKey(r));
  return {key:"category:"+f,label:f,exportLabel:f+" · "+metricLabel+" ("+metricUnit+")",value:r=>r.categories[f]?.[matrixMetric]??null,
   exportColor:r=>rankColors[rank(r)],cellClassName:r=>rank(r)?"fm-employee-rank-"+rank(r):undefined,
   render:r=>{
    const value=r.categories[f]?.[matrixMetric],place=rank(r);
    return value==null?"—":<span title={place?place+"º puesto":undefined}
     aria-label={place?metricFormat(value)+", "+place+"º puesto":undefined}>{metricFormat(value)}</span>;
   },align:"center",searchable:false};
 })];
 if(!ready(result)||!visible.length)return <>
  <PendingTableHeading icon={Table2} title="Ventas por empleado y categoría"/>
  {periodControls}
  {!ready(result)?<QueryStatus result={result} label="Consultando categorías…"/>:<p className="fm-so-status">No hay categorías disponibles en este período.</p>}
 </>;
 return <>
  <ListTable visualTable heading={<SalesCardHeading icon={Table2} title="Ventas por empleado y categoría"/>}
   beforeTable={<>
  {periodControls}
  <div className="fm-employee-matrix-controls">
   <div className="fm-so-segment" role="group" aria-label="Indicador por categoría">
    {Object.entries(metrics).map(([key,[label]])=><button type="button" key={key} aria-pressed={matrixMetric===key} className={matrixMetric===key?"is-active":""} onClick={()=>setMatrixMetric(key)}>{label}</button>)}
   </div>
   <div className="fm-employee-rank-legend" aria-label="Puestos por categoría">
    {[1,2,3].map(n=><span key={n} className={"fm-employee-rank-"+n}>{n}º puesto</span>)}
   </div>
  </div>
   </>} paginationScroll="table" rows={cohort} columns={cols} rowKey={employeeKey}
   pageSizes={[10,25,50,100,0]} tableClass="fm-employee-category-matrix" defaultSort={{key:visible.length?"category:"+visible[0]:"name",direction:visible.length?"desc":"asc"}}
   summaryRow={items=>categoryMatrixSummary(items,visible)} label="Ventas por empleado y categoría" exportFileName="Ventas por empleado y categoría"/>
  <small>0: sin movimientos vinculados; —: dato desconocido, categoría no disponible o media sin tickets. Puestos según el indicador elegido, respecto a todos los empleados de las farmacias seleccionadas.</small>
 </>;
}

const segmentName=(key,client)=>key==="MEDICACION"?"Farmacia · Medicación":key==="PARAFARMACIA"?
 (client==="ampedia"?"Ampedia · Parafarmacia":"Parafarmacia"):key;
function Breakdown({actual,historical,catalog,priorCatalog,currentRecords,priorRecords,group,keys,period,clientSlug}){
 const [mode,setMode]=useState("monthly");
 const [segment,setSegment]=useState("Consolidado");
 const [a,b]=useMemo(()=>[
  segmentReport(actual,catalog,group,keys,currentRecords),
  segmentReport(historical,priorCatalog,group,keys,priorRecords,1)
 ],[actual,historical,catalog,priorCatalog,group,JSON.stringify(keys),currentRecords,priorRecords]);
 const modes={monthly:"Por mes",employees:"Por empleado",total:"Total del período"};
 const cols=[
  ...(mode==="employees"?identityColumns:mode==="monthly"?[{key:"period",label:"Mes",value:r=>r.period}]:[]),
  {key:"segment",label:"Segmento",value:r=>segmentName(r.segment,clientSlug)},
  metric("priorSales","PVP anterior",euro),metric("sales","PVP actual",euro),changeMetric("growth","Crecimiento (%)",percentage),
  metric("priorTickets","Op. anteriores",integer),metric("tickets","Op. actuales",integer),changeMetric("delta","Δ operaciones",integer),
  metric("priorAverage","Ticket anterior",euro),metric("average","Ticket actual",euro),changeMetric("change","Δ ticket (€)",euro)
 ];
 const series=map=>[...map.monthly.values()].flat().filter(r=>r.segment===segment);
 return <>
  <section className="card fm-so-family">
   <ListTable visualTable heading={<SalesCardHeading icon={Table2} title="Ventas, operaciones y ticket por segmento"/>}
    beforeTable={<div className="fm-so-segment">{Object.entries(modes).map(([id,label])=>
    <button type="button" key={id} className={mode===id?"is-active":""} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div>} key={mode} rows={segmentComparisons(a,b,mode)} columns={cols} rowKey={r=>r.id}
    label={"Comparativa por segmento · "+modes[mode]} paginationScroll="table" pageSizes={[25,50,100,0]}/>
  </section>
  <Evolution currentRecords={series(a)} priorRecords={series(b)} period={period} segmentLabel={segmentName(segment,clientSlug)}>
   {["Consolidado","MEDICACION","PARAFARMACIA"].map(id=><button type="button" key={id} aria-pressed={segment===id}
    className={segment===id?"is-active":""} onClick={()=>setSegment(id)}>{segmentName(id,clientSlug)}</button>)}
  </Evolution>
 </>;
}
function Brands({clientSlug,period,employee,group}){
 const [state,set]=useState({});
 React.useEffect(()=>{
  const c=new AbortController();
  async function load(range){
   const query=new URLSearchParams({desde:range.from,hasta:range.to,farmacias:employee.pharmacyId,seller:employee.sellerId});
   const res=await fetch("/api/analytics/ventas/rendimiento-empleados-marcas?"+query,{headers:{"X-Farmetrica-Cliente":clientSlug},signal:c.signal});
   const body=await res.json();
   if(!res.ok)throw Error(body.error||"No se pudieron consultar las marcas");
   return new Map(body.rows.map(r=>[JSON.stringify([r.category,r.brand]),r]));
  }
  (async()=>{
   const a=await load(period),b=await load(previousYear(period));
   const rows=[...new Set([...a.keys(),...b.keys()])].map(id=>{
    const sales=a.has(id)?a.get(id).sales:0,prior=b.has(id)?b.get(id).sales:0;
    return {...(a.get(id)||b.get(id)),id,sales,prior,growth:growth(sales,prior),delta:difference(sales,prior)};
   });
   if(!c.signal.aborted)set({rows});
  })().catch(e=>{if(!c.signal.aborted)set({error:e.message})});
  return ()=>c.abort();
 },[period.from,period.to,clientSlug,employee.pharmacyId,employee.sellerId]);
 return <section className="card fm-so-family">
  <ListTable visualTable heading={<SalesCardHeading icon={Layers3} title={"Marcas por categoría · "+employee.name+" · "+employee.pharmacy}}/>}
   beforeTable={state.error?<p role="alert">{state.error}</p>:null} loading={!state.rows&&!state.error}
   loadingLabel="Consultando marcas…" label={"Marcas · "+employee.name} rows={(state.rows||[]).filter(r=>!group||r.category===group)}
   rowKey={r=>r.id} columns={[{key:"category",label:"Categoría",value:r=>r.category},{key:"brand",label:"Marca",value:r=>r.brand},
    metric("prior","PVP anterior",euro),metric("sales","PVP actual",euro),changeMetric("delta","Variación (€)",euro),
    changeMetric("growth","Crecimiento (%)",percentage)]} defaultSort={{key:"sales",direction:"desc"}}/>
 </section>;
}
function Individual({employee,clientSlug,period,role,group}){
 const [brands,show]=useState(false),[review,open]=useState(false);
 const admin=["administrador","superadministrador"].includes(role);
 const year=period.to.slice(0,4);
 return <>
  <section className="card fm-so-family">
   <SalesCardHeading icon={Users} title={employee.name+" · "+employee.pharmacy}/>
   <div className="fm-so-controls">
    <button type="button" className="btn btn-secondary btn-sm" onClick={()=>show(!brands)}>{brands?"Ocultar":"Ver"} marcas por categoría</button>
    {admin&&<button type="button" className="btn btn-secondary btn-sm" onClick={()=>open(!review)}>{review?"Cerrar":"Abrir"} ficha de objetivos y pluses · {year}</button>}
   </div>
  </section>
  {brands&&<Brands {...{employee,period,clientSlug,group}}/>}
  {admin&&review&&<EmployeeReview {...{employee,clientSlug,year}}/>}
 </>;
}

export default function EmployeePerformance({clientSlug,pharmacies,role}){
 const [form,setForm]=useState(()=>{
  const saved=readSharedReportFilters(clientSlug,new Set(periods.map(([id])=>id)));
  return {period:"this_month",customFrom:"",customTo:"",...saved,
   pharmacyIds:reconcilePharmacyIds(saved.pharmacyIds,pharmacies)};
 });
 const [asOf,refresh]=useState(()=>new Date());
 const zone=clientSlug==="ampedia"?"Europe/Madrid":Intl.DateTimeFormat().resolvedOptions().timeZone;
 const period=resolveSalesPeriod(form.period,asOf,{from:form.customFrom,to:form.customTo},zone);
 const monthly=useSalesOverviewData("rendimiento-empleados-mensual",{
  clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime()
 });
 const previous=previousYear(period);
 const [matrixPeriod,setMatrixPeriod]=useState("current"),[matrixMetric,setMatrixMetric]=useState("sales"),[group,setGroup]=useState("");
 const [selectedEmployees,setSelectedEmployees]=useState([]),[showReferences,setShowReferences]=useState(false);
 const kind="category";
 const priorMonthly=useSalesOverviewData("rendimiento-empleados-mensual",{
  clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime()
 });
 const resource="rendimiento-empleados-categorias";
 const detail=useSalesOverviewData(resource,{clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime()});
 const priorDetail=useSalesOverviewData(resource,{clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime()});
 // Los cierres detallados ya incluyen el total de documentos. No esperar
 // al resumen si los cierres terminan antes o el resumen falla.
 const result=ready(detail)?detail:monthly,comparison=ready(priorDetail)?priorDetail:priorMonthly;
 const actual=recordsOf(detail),historical=recordsOf(priorDetail),catalog=detail.data?.categories,priorCatalog=priorDetail.data?.categories;
 const options=useMemo(()=>[...new Set([...employeeGroupOptions(actual,kind,catalog),...employeeGroupOptions(historical,kind,priorCatalog)])],[actual,historical,kind,catalog,priorCatalog]);
 const currentSource=group?detail:result,priorSource=group?priorDetail:comparison;
 const currentRecords=useMemo(()=>scopedEmployeeRecords(recordsOf(currentSource),{kind,catalog,group}),[currentSource.data,kind,catalog,group]);
 const priorRecords=useMemo(()=>scopedEmployeeRecords(recordsOf(priorSource),{kind,catalog:priorCatalog,group}),[priorSource.data,kind,priorCatalog,group]);
 const allCurrent=useMemo(()=>employeeTotals(currentRecords),[currentRecords]),allPrior=useMemo(()=>employeeTotals(priorRecords),[priorRecords]);
 const baseCurrent=useMemo(()=>group?employeeTotals(recordsOf(result)):allCurrent,[result.data,group,allCurrent]);
 const basePrior=useMemo(()=>group?employeeTotals(recordsOf(comparison)):allPrior,[comparison.data,group,allPrior]);
 const rankingKeys=useMemo(()=>[...new Set([...baseCurrent,...basePrior].map(employeeKey))],[baseCurrent,basePrior]);
 const employeeOptions=[...new Map([...baseCurrent,...basePrior].map(r=>[employeeKey(r),{value:employeeKey(r),label:r.name+" · "+r.pharmacy}])).values()];
 const keys=useMemo(()=>rankingKeys.filter(key=>!selectedEmployees.length||selectedEmployees.includes(key)),[rankingKeys,selectedEmployees]);
 const rows=filterEmployeeRecords(allCurrent,keys),priorRows=filterEmployeeRecords(allPrior,keys);
 const totals=summary(rows),priorTotals=summary(priorRows);
 const currentReady=ready(currentSource),priorReady=ready(priorSource);
 const tableRows=employeeBenchmarks(compareEmployees(rows,priorRows,false),allCurrent,allPrior,priorReady);
 const currentSegments=useMemo(()=>ready(detail)?employeeSegmentSummary(actual,catalog,group,keys,currentRecords):null,[detail.status,actual,catalog,group,keys,currentRecords]);
 const priorSegments=useMemo(()=>ready(priorDetail)?employeeSegmentSummary(historical,priorCatalog,group,keys,priorRecords):null,[priorDetail.status,historical,priorCatalog,group,keys,priorRecords]);
 const individual=selectedEmployees.length===1&&[...baseCurrent,...basePrior].find(r=>employeeKey(r)===selectedEmployees[0]&&r.sellerId!=null&&String(r.sellerId).trim());
 const matrixResult=matrixPeriod==="current"?detail:priorDetail;
 const groups=group?[group]:options;
 const matrix=useMemo(()=>categoryMatrix(actual,kind,catalog),[actual,catalog]);
 const priorMatrix=useMemo(()=>categoryMatrix(historical,kind,priorCatalog),[historical,priorCatalog]);
 const linkWarning=useMemo(()=>categoryLinkWarning(actual,catalog)||categoryLinkWarning(historical,priorCatalog),[actual,catalog,historical,priorCatalog]);
 const categoryRows=useMemo(()=>ready(detail)?reportCategoryComparison(actual,historical,{matrix,priorMatrix,groups,keys,priorReady:ready(priorDetail)}):[],
  [matrix,priorMatrix,detail.status,priorDetail.status,group,options,keys]);
 function change(patch){
  setForm(prev=>({...prev,...patch}));
  updateSharedReportFilters(clientSlug,patch);
 }
 const from=form.period==="custom"?form.customFrom:period.from;
 const to=form.period==="custom"?form.customTo:period.to;
 const dates=(customFrom,customTo)=>change({period:"custom",customFrom,customTo});
 return <div className="fm-demo fm-demo-v2">
  <ReportPageHeader title="Rendimiento de empleados" period={period}
   refreshing={result.status==="loading"||detail.status==="loading"||priorDetail.status==="loading"} onRefresh={()=>refresh(new Date())}/>
  <ReportFilterBar periodKey={form.period} periodOptions={periods}
   onPeriodChange={key=>{
    if(key==="first_semester"||key==="second_semester"){
     const year=resolveSalesPeriod("today",asOf,{},zone).from.slice(0,4);
     const today=resolveSalesPeriod("today",asOf,{},zone).to;
     const start=year+(key==="first_semester"?"-01-01":"-07-01");
     const end=year+(key==="first_semester"?"-06-30":"-12-31");
     dates(start,start>today?end:end>today?today:end);
    }else if(key==="custom")dates(from,to);
    else change({period:key});
   }}
   pharmacies={pharmacies} pharmacyIds={form.pharmacyIds}
   onPharmacyChange={ids=>change({pharmacyIds:reconcilePharmacyIds(ids,pharmacies)})}
   alwaysShowDates customFrom={from} customTo={to}
   onCustomFromChange={v=>dates(v,to)} onCustomToChange={v=>dates(from,v)}>
   <div className="fm-unified-filter" data-report-filter={selectedEmployees.length?"Empleados: "+employeeOptions.filter(x=>selectedEmployees.includes(x.value)).map(x=>x.label).join(", "):"Todos los empleados"}><span>Empleados</span>
    <MultiSelectFilter label="Empleados" options={employeeOptions} value={selectedEmployees} onChange={setSelectedEmployees} placeholder="Todos los empleados"/>
   </div>
   <label className="fm-unified-filter" data-report-filter={group||"Todas las categorías"}><span>Categoría</span><select value={group} onChange={e=>setGroup(e.target.value)}><option value="">Todas</option>{group&&!options.includes(group)&&<option value={group}>{group}</option>}{options.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
  </ReportFilterBar>
  {!period.valid?<p role="alert">{period.reason}</p>:!currentReady?<QueryStatus result={currentSource} label="Consultando ventas por empleado…"/>:<>
    <section className="fm-employee-summary">
    <ReportExport name="Indicadores de rendimiento de empleados" disabled={!rows.length} data={()=>[
     ["Indicador","Período seleccionado","Año anterior","Variación (%)"],
     ...indicators.filter(col=>col.key!=="average").map(col=>[col.label,totals[col.key]??null,priorReady?priorTotals[col.key]??null:null,priorReady?growth(totals[col.key],priorTotals[col.key]):null])
    ]}/>
    <SalesCardHeading icon={Users} title="Indicadores de rendimiento"/>
    <div className="fm-demo-kpis">{indicators.filter(col=>col.key!=="average").map(col=>
     <div key={col.key} className="card fm-demo-kpi"><span>{col.label}</span>
      <KpiValue loading={false} label={col.label} value={col.render(totals)}/>
      {priorReady&&<small className="fm-kpi-caption">Ref. {col.render(priorTotals)} · {sign(growth(totals[col.key],priorTotals[col.key]),percentage)}</small>}
     </div>)}</div>
    </section>
    <TicketMeanCards totals={totals} priorTotals={priorTotals} priorReady={priorReady} priorLoading={priorSource.status==="loading"} detail={detail} priorDetail={priorDetail} groupsCurrent={currentSegments} groupsPrior={priorSegments} clientSlug={clientSlug}/>
    <small className="fm-employee-scope-note">{group?<>Los tickets incluyen operaciones con productos de {group}. El ticket medio utiliza únicamente el importe de esa agrupación.</>:<>Todas: los indicadores incluyen también ventas sin clasificación en las categorías mostradas.</>}</small>
    {individual?<Individual key={JSON.stringify([selectedEmployees,period.from,period.to,asOf])} employee={individual} {...{role,group,period,clientSlug}}/>:
     <small className="fm-employee-scope-note">Selecciona un empleado para consultar sus marcas{["administrador","superadministrador"].includes(role)?" y su ficha de objetivos y pluses":""}.</small>}
    <section className="card fm-so-family">
     <CategoryMatrix result={matrixResult} matrix={matrixPeriod==="current"?matrix:priorMatrix} groups={groups} keys={keys} rankingKeys={rankingKeys} matrixMetric={matrixMetric} setMatrixMetric={setMatrixMetric} periodControls={<div className="fm-so-segment fm-employee-period" role="group" aria-label="Período de la matriz">
      <button type="button" aria-pressed={matrixPeriod==="current"} className={matrixPeriod==="current"?"is-active":""} onClick={()=>setMatrixPeriod("current")}>Período seleccionado</button>
      <button type="button" aria-pressed={matrixPeriod==="previous"} className={matrixPeriod==="previous"?"is-active":""} onClick={()=>setMatrixPeriod("previous")}>Año anterior</button>
     </div>}/>
    </section>
    <section className="card fm-so-family">
     <ListTable visualTable heading={<SalesCardHeading icon={Users} title="Rendimiento por empleado y farmacia"/>}
      beforeTable={<>
     <div className="fm-so-controls"><button type="button" className="btn btn-secondary btn-sm" aria-pressed={showReferences} onClick={()=>setShowReferences(v=>!v)}>{showReferences?"Ocultar referencias de farmacia":"Mostrar referencias de farmacia"}</button></div>
     {totals.sales==null&&<p role="status" className="fm-inline-status">Faltan importes PVP o asignaciones. Los valores incompletos se muestran con un guion.</p>}
     {!priorReady&&<QueryStatus result={priorSource} label="Consultando datos del año anterior…"/>}
      </>} paginationScroll="table" rows={tableRows} columns={comparisonColumns(showReferences)} rowKey={employeeKey} onRowClick={r=>setSelectedEmployees([employeeKey(r)])}
      defaultSort={{key:"sales",direction:"desc"}} summaryRow={items=>employeeBenchmarkSummary(items,allCurrent,allPrior,priorReady)} label="Rendimiento por empleado y farmacia"
      exportFileName="Rendimiento de empleados"/>
    </section>
    <section className="card fm-so-family">
     {!ready(detail)?<>
      <PendingTableHeading icon={Layers3} title="Crecimiento por categoría"/>
      <QueryStatus result={detail} label="Consultando agrupaciones…"/>
     </>:<ListTable visualTable heading={<SalesCardHeading icon={Layers3} title="Crecimiento por categoría"/>}
      beforeTable={<>
      {!ready(priorDetail)&&<QueryStatus result={priorDetail} label="Consultando año anterior…"/>}
      {linkWarning&&<p role="status" className="fm-inline-status">Faltan asignaciones de artículos en alguna farmacia o período.</p>}
      </>} paginationScroll="table" rows={categoryRows} columns={[
       {key:"name",label:"Categoría",value:r=>r.name},
       metric("priorSales","PVP año anterior",euro),metric("sales","PVP actual",euro),
       changeMetric("variation","Variación (€)",euro),changeMetric("growth","Crecimiento (%)",percentage),
       metric("priorTickets","Operaciones año anterior",integer),metric("tickets","Operaciones actuales",integer),
       metric("priorAverage","Ticket medio año anterior",euro),metric("average","Ticket medio actual",euro)
      ]} rowKey={r=>r.name} defaultSort={{key:"sales",direction:"desc"}} label="Crecimiento por categoría" exportFileName="Crecimiento por categoría"/>}
    </section>
    {ready(detail)&&ready(priorDetail)&&priorReady?
     <Breakdown {...{actual,historical,catalog,priorCatalog,currentRecords,priorRecords,group,keys,period,clientSlug}}/>:
     <Evolution currentRecords={filterEmployeeRecords(currentRecords,keys)} priorRecords={filterEmployeeRecords(priorRecords,keys)} period={period}/>}

   </>}
 </div>;
}
