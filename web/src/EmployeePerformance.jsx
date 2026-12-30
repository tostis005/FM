import React,{useState,useMemo} from "react";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {useSalesOverviewData} from "./SalesOverview.jsx";
import {KpiValue} from "./LoadingState.jsx";
import ListTable from "./ListTable.jsx";
import {euro,decimal,integer,percentage} from "./localeES.js";
import {employeeTotals,employeeKey,categoryMatrix,categoryRanks,employeeEvolution,previousYear,summary,growth,compareEmployees,categoryLinkWarning,scopedEmployeeRecords,employeeGroupOptions,filterEmployeeRecords,reportCategoryComparison,reportComparisonSummary,categoryMatrixSummary} from "./employeePerformance.js";
import {BarChart,Bar,XAxis,YAxis,Tooltip,Legend,CartesianGrid,ResponsiveContainer} from "recharts";
import {ReportExport} from "./ReportExport.jsx";
import {Users,TrendingUp,Layers3} from "lucide-react";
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
const recordsOf=r=>r.data?.rows||[];
const sign=(value,format)=>value==null?"—":(value>0?"+":"")+format(value);
const changeMetric=(key,label,format)=>({...metric(key,label,format),render:r=>sign(r[key],format)});
function QueryStatus({result,label}){
 return result.status==="error"?<p className="fm-so-error" role="alert">{result.error}</p>:
  <p className="fm-so-status" role="status">{result.message||label}</p>;
}
function comparisonColumns(){
 return [...identityColumns,
  {...metric("salesPrior","PVP año anterior",euro),group:"Año anterior"},
  {...metric("ticketsPrior","Operaciones año anterior",integer),group:"Año anterior"},
  {...metric("averagePrior","Ticket medio año anterior",euro),group:"Año anterior"},
  {...metric("sales","PVP actual",euro),group:"Período seleccionado"},
  {...metric("tickets","Operaciones actuales",integer),group:"Período seleccionado"},
  {...metric("average","Ticket medio actual",euro),group:"Período seleccionado"},
  {...changeMetric("salesGrowth","Ventas (%)",percentage),group:"Variación"},
  {...changeMetric("ticketsGrowth","Operaciones (%)",percentage),group:"Variación"},
  {...changeMetric("averageChange","Ticket medio (€)",euro),group:"Variación"},
  {...changeMetric("averageGrowth","Ticket medio (%)",percentage),group:"Variación"},
  ...indicators.slice(3),metric("share","% de la farmacia",percentage)];
}
function Evolution({currentRecords,priorRecords,period}){
 const [evolutionMetric,setEvolutionMetric]=useState("average");
 const measures={average:["Ticket medio",euro],sales:["PVP con descuento",euro],tickets:["Operaciones",integer]};
 const [chartTitle,chartFormat]=measures[evolutionMetric];
 const evolution=employeeEvolution(currentRecords,priorRecords,period,null,evolutionMetric);

 return <section className="card fm-so-family">
   <ReportExport name={"Evolución mensual · "+chartTitle} disabled={!evolution.some(r=>r.current!=null||r.previous!=null)} data={()=>[
    ["Mes actual","Mes año anterior",chartTitle+" actual",chartTitle+" año anterior","Variación (%)"],
    ...evolution.map(r=>[r.month,r.priorMonth,r.current,r.previous,growth(r.current,r.previous)])]}/>
   <SalesCardHeading icon={TrendingUp} title={"Evolución mensual · "+chartTitle}/>
   <div className="fm-so-controls"><div className="fm-so-segment" role="group" aria-label="Indicador de evolución">
    {Object.entries(measures).map(([id,[label]])=><button type="button" key={id} aria-pressed={evolutionMetric===id}
      className={evolutionMetric===id?"is-active":""} onClick={()=>setEvolutionMetric(id)}>{label}</button>)}
   </div></div>
   <ResponsiveContainer width="100%" height={290}>
    <BarChart data={evolution} margin={{top:12,right:16,bottom:8,left:12}}>
     <CartesianGrid vertical={false} stroke="#e1ebe6"/>
     <XAxis dataKey="label" minTickGap={12} tick={{fontSize:11}}/><YAxis tickFormatter={v=>v.toLocaleString("es-ES",{notation:"compact"})} width={65}/>
     <Tooltip formatter={v=>chartFormat(v)} cursor={{fill:"#f1f6f4"}}/>
     <Legend iconType="circle" iconSize={10}/><Bar dataKey="current" name="Período seleccionado" fill="#08765a" maxBarSize={48} radius={[4,4,0,0]}/>
     <Bar dataKey="previous" name="Año anterior" fill="#34559a" maxBarSize={48} radius={[4,4,0,0]}/>
    </BarChart>
   </ResponsiveContainer>
  </section>;
}
function CategoryMatrix({records,catalog,kind,groups,keys,rankingKeys}){
 const {families,rows}=useMemo(()=>categoryMatrix(records,kind,catalog),[records,kind,catalog]);
 const visible=groups.filter(f=>families.includes(f));
 const cohort=filterEmployeeRecords(rows,keys);
 const ranks=useMemo(()=>categoryRanks(filterEmployeeRecords(rows,rankingKeys),families),[rows,rankingKeys,families]);
 const cols=[...identityColumns,...visible.map(f=>{
  const rank=r=>ranks.get(f)?.get(employeeKey(r));
  return {key:"category:"+f,label:f,exportLabel:f+" (€)",value:r=>r.categories[f]?.sales??null,
   exportColor:r=>rankColors[rank(r)],cellClassName:r=>rank(r)?"fm-employee-rank-"+rank(r):undefined,
   render:r=>{
    const value=r.categories[f]?.sales,place=rank(r);
    return value==null?"—":<span title={place?place+"º puesto":undefined}
     aria-label={place?euro(value)+", "+place+"º puesto":undefined}>{euro(value)}</span>;
   },align:"center",searchable:false};
 })];
 if(!visible.length)return <p className="fm-so-status">No hay agrupaciones disponibles en este período.</p>;
 return <>
  <div className="fm-employee-matrix-controls">
   <div className="fm-employee-rank-legend" aria-label="Puestos por categoría">
    {[1,2,3].map(n=><span key={n} className={"fm-employee-rank-"+n}>{n}º puesto</span>)}
   </div>
  </div>
  <ListTable paginationScroll="table" rows={cohort} columns={cols} rowKey={employeeKey}
   pageSizes={[10,25,50,100,0]} tableClass="fm-employee-category-matrix" defaultSort={{key:visible.length?"category:"+visible[0]:"name",direction:visible.length?"desc":"asc"}}
   summaryRow={items=>categoryMatrixSummary(items,visible)} label={"Ventas por empleado y "+(kind==="category"?"categoría":"familia")} exportFileName="Ventas por empleado y agrupación"/>
  <small>0 €: sin ventas vinculadas; —: importe desconocido, categoría no disponible o falta de asignaciones en la farmacia. Puestos calculados respecto a todos los empleados de la selección de farmacias.</small>
 </>;
}

export default function EmployeePerformance({clientSlug,pharmacies}){
 const [form,setForm]=useState(()=>{
  const saved=readSharedReportFilters(clientSlug,new Set(periods.map(([id])=>id)));
  return {period:"this_month",customFrom:"",customTo:"",...saved,
   pharmacyIds:reconcilePharmacyIds(saved.pharmacyIds,pharmacies)};
 });
 const [asOf,refresh]=useState(()=>new Date());
 const zone=clientSlug==="ampedia"?"Europe/Madrid":Intl.DateTimeFormat().resolvedOptions().timeZone;
 const period=resolveSalesPeriod(form.period,asOf,{from:form.customFrom,to:form.customTo},zone);
 const result=useSalesOverviewData("rendimiento-empleados-mensual",{
  clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime()
 });
 const previous=previousYear(period);
 const [matrixPeriod,setMatrixPeriod]=useState("current"),[onlyCurrent,setOnlyCurrent]=useState(false);
 const [kind,setKind]=useState("category"),[group,setGroup]=useState("");
 const [selectedEmployees,setSelectedEmployees]=useState([]),[tableView,setTableView]=useState("performance");
 const comparison=useSalesOverviewData("rendimiento-empleados-mensual",{
  clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)
 });
 const resource=kind==="category"?"rendimiento-empleados-categorias":"rendimiento-empleados-detalle";
 const detail=useSalesOverviewData(resource,{clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)});
 const priorDetail=useSalesOverviewData(resource,{clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)&&["ready","error"].includes(detail.status)});
 const actual=recordsOf(detail),historical=recordsOf(priorDetail),catalog=detail.data?.categories,priorCatalog=priorDetail.data?.categories;
 const options=useMemo(()=>[...new Set([...employeeGroupOptions(actual,kind,catalog),...employeeGroupOptions(historical,kind,priorCatalog)])],[actual,historical,kind,catalog,priorCatalog]);
 const currentSource=group?detail:result,priorSource=group?priorDetail:comparison;
 const currentRecords=useMemo(()=>scopedEmployeeRecords(recordsOf(currentSource),{kind,catalog,group}),[currentSource.data,kind,catalog,group]);
 const priorRecords=useMemo(()=>scopedEmployeeRecords(recordsOf(priorSource),{kind,catalog:priorCatalog,group}),[priorSource.data,kind,priorCatalog,group]);
 const allCurrent=useMemo(()=>employeeTotals(currentRecords),[currentRecords]),allPrior=useMemo(()=>employeeTotals(priorRecords),[priorRecords]);
 const baseCurrent=useMemo(()=>employeeTotals(recordsOf(result)),[result.data]),basePrior=useMemo(()=>employeeTotals(recordsOf(comparison)),[comparison.data]);
 const activityKeys=new Set(allCurrent.filter(r=>r.tickets>0).map(employeeKey));
 const rankingKeys=[...new Set([...baseCurrent,...basePrior].map(employeeKey))].filter(key=>!onlyCurrent||activityKeys.has(key));
 const employeeOptions=[...new Map([...baseCurrent,...basePrior].map(r=>[employeeKey(r),{value:employeeKey(r),label:r.name+" · "+r.pharmacy}])).values()];
 const keys=rankingKeys.filter(key=>!selectedEmployees.length||selectedEmployees.includes(key));
 const rows=filterEmployeeRecords(allCurrent,keys),priorRows=filterEmployeeRecords(allPrior,keys);
 const tableRows=compareEmployees(rows,priorRows,false);
 const totals=summary(rows),priorTotals=summary(priorRows);
 const currentReady=ready(currentSource),priorReady=ready(priorSource);
 const matrixResult=matrixPeriod==="current"?detail:priorDetail;
 const groups=group?[group]:options;
 const categoryRows=useMemo(()=>ready(detail)?reportCategoryComparison(actual,historical,{kind,catalog,priorCatalog,groups,keys,priorReady:ready(priorDetail)}):[],[detail.data,priorDetail.data,detail.status,priorDetail.status,kind,catalog,priorCatalog,group,options,keys.join("|")]);
 function change(patch){
  setForm(prev=>({...prev,...patch}));
  updateSharedReportFilters(clientSlug,patch);
 }
 const from=form.period==="custom"?form.customFrom:period.from;
 const to=form.period==="custom"?form.customTo:period.to;
 const dates=(customFrom,customTo)=>change({period:"custom",customFrom,customTo});
 return <div className="fm-demo fm-demo-v2">
  <ReportPageHeader title="Rendimiento de empleados" period={period}
   refreshing={result.status==="loading"} onRefresh={()=>refresh(new Date())}/>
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
   <label className="fm-unified-filter"><span>Desglose</span><select value={kind} onChange={e=>{setKind(e.target.value);setGroup("");}}><option value="category">Categorías</option><option value="family">Familias</option></select></label>
   <label className="fm-unified-filter" data-report-filter={group||"Todas las agrupaciones"}><span>{kind==="category"?"Categoría":"Familia"}</span><select value={group} onChange={e=>setGroup(e.target.value)}><option value="">Todas</option>{group&&!options.includes(group)&&<option value={group}>{group}</option>}{options.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
   <label className="fm-unified-filter"><span>Actividad</span><select value={onlyCurrent?"current":"all"} onChange={e=>setOnlyCurrent(e.target.value==="current")}><option value="all">Todos los empleados</option><option value="current">Con actividad actual</option></select></label>
  </ReportFilterBar>
  {!period.valid?<p role="alert">{period.reason}</p>:!currentReady?<QueryStatus result={currentSource} label="Consultando ventas por empleado…"/>:<>
    <div className="fm-demo-kpis">{indicators.map(col=>
     <div key={col.key} className="card fm-demo-kpi"><span>{col.label}</span>
      <KpiValue loading={false} label={col.label} value={col.render(totals)}/>
      {priorReady&&<small className="fm-kpi-caption">Ref. {col.render(priorTotals)} · {sign(growth(totals[col.key],priorTotals[col.key]),percentage)}</small>}
     </div>)}</div>
    <small className="fm-employee-scope-note">{group?<>Los tickets incluyen operaciones con productos de {group}. El ticket medio utiliza únicamente el importe de esa agrupación.</>:<>Todas: los indicadores incluyen también ventas sin clasificación en las agrupaciones mostradas.</>}</small>
    <section className="card fm-so-family">
     <SalesCardHeading icon={Users} title="Rendimiento por empleado y farmacia"/>
     <div className="fm-so-controls"><div className="fm-so-segment" role="group" aria-label="Vista del rendimiento">
      <button type="button" aria-pressed={tableView==="performance"} className={tableView==="performance"?"is-active":""} onClick={()=>setTableView("performance")}>Ventas y ticket medio</button>
      <button type="button" aria-pressed={tableView==="matrix"} className={tableView==="matrix"?"is-active":""} onClick={()=>setTableView("matrix")}>Ventas por {kind==="category"?"categoría":"familia"}</button>
     </div></div>
     {tableView==="performance"?<>
      {totals.sales==null&&<p role="status" className="fm-inline-status">Faltan importes PVP o asignaciones. Los valores incompletos se muestran con un guion.</p>}
      {!priorReady&&<QueryStatus result={priorSource} label="Consultando datos del año anterior…"/>}
      <ListTable paginationScroll="table" rows={tableRows} columns={comparisonColumns()} rowKey={employeeKey} onRowClick={r=>setSelectedEmployees([employeeKey(r)])}
       defaultSort={{key:"sales",direction:"desc"}} summaryRow={items=>reportComparisonSummary(items,allCurrent,allPrior,priorReady)} label="Ventas y ticket medio por empleado"
       exportFileName="Rendimiento de empleados"/>
     </>:<>
      <div className="fm-so-segment fm-employee-period" role="group" aria-label="Período de la matriz">
       <button type="button" aria-pressed={matrixPeriod==="current"} className={matrixPeriod==="current"?"is-active":""} onClick={()=>setMatrixPeriod("current")}>Período seleccionado</button>
       <button type="button" aria-pressed={matrixPeriod==="previous"} className={matrixPeriod==="previous"?"is-active":""} onClick={()=>setMatrixPeriod("previous")}>Año anterior</button>
      </div>
      {!ready(matrixResult)?<QueryStatus result={matrixResult} label="Consultando agrupaciones…"/>:
       <CategoryMatrix records={recordsOf(matrixResult)} catalog={matrixResult.data?.categories} kind={kind} groups={groups} keys={keys} rankingKeys={rankingKeys}/>}
     </>}
    </section>
    <section className="card fm-so-family">
     <SalesCardHeading icon={Layers3} title={"Crecimiento por "+(kind==="category"?"categoría":"familia")}/>
     {!ready(detail)?<QueryStatus result={detail} label="Consultando agrupaciones…"/>:<>
      {!ready(priorDetail)&&<QueryStatus result={priorDetail} label="Consultando año anterior…"/>}
      {kind==="category"&&(categoryLinkWarning(actual,catalog)||categoryLinkWarning(historical,priorCatalog))&&<p role="status" className="fm-inline-status">Faltan asignaciones de artículos en alguna farmacia o período.</p>}
      <ListTable paginationScroll="table" rows={categoryRows} columns={[
       {key:"name",label:kind==="category"?"Categoría":"Familia",value:r=>r.name},
       metric("priorSales","PVP año anterior",euro),metric("sales","PVP actual",euro),
       changeMetric("variation","Variación (€)",euro),changeMetric("growth","Crecimiento (%)",percentage),
       metric("priorTickets","Operaciones año anterior",integer),metric("tickets","Operaciones actuales",integer),
       metric("priorAverage","Ticket medio año anterior",euro),metric("average","Ticket medio actual",euro)
      ]} rowKey={r=>r.name} defaultSort={{key:"sales",direction:"desc"}} label={"Crecimiento por "+(kind==="category"?"categoría":"familia")} exportFileName="Crecimiento por agrupación"/>
     </>}
    </section>
    <Evolution currentRecords={filterEmployeeRecords(currentRecords,keys)} priorRecords={filterEmployeeRecords(priorRecords,keys)} period={period}/>
   </>}
 </div>;
}
