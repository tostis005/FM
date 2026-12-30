import React,{useState,useMemo} from "react";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {useSalesOverviewData} from "./SalesOverview.jsx";
import {KpiValue} from "./LoadingState.jsx";
import ListTable from "./ListTable.jsx";
import {euro,decimal,integer,percentage} from "./localeES.js";
import {employeeTotals,employeeKey,categoryMatrix,categoryRanks,employeeEvolution,previousYear,difference,summary,growth,compareEmployees,comparisonSummary,selectCategories,categoryComparison,categoryLinkWarning} from "./employeePerformance.js";
import {BarChart,Bar,XAxis,YAxis,Tooltip,Legend,CartesianGrid,ResponsiveContainer} from "recharts";
import {ReportExport} from "./ReportExport.jsx";
import {Users,TrendingUp,Layers3,UserRound,Table2} from "lucide-react";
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
const display=(value,format)=>value==null?"—":format(value);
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
function CategoryPicker({options,selection,setSelection}){
 const chosen=(selection??[]).filter(f=>options.includes(f));
 return <div className="fm-employee-category-picker" data-report-filter={chosen.length?"Categorías: "+chosen.join(", "):"Todas las categorías"}>
  <MultiSelectFilter label="Categorías" options={options} value={chosen} onChange={setSelection} placeholder="Todas las categorías"/>
  <button type="button" className="btn btn-secondary btn-sm" onClick={()=>setSelection([])}>Todas</button>
  <small>{chosen.length||options.length} de {options.length} categorías</small>
 </div>;
}
function CategoryComparison({current,prior,employee,kind="category",selection,title}){
 const actual=recordsOf(current),historical=ready(prior)?recordsOf(prior):[];
 const catalog=current.data?.categories,priorCatalog=prior.data?.categories;
 const data=useMemo(()=>categoryComparison(actual,historical,{kind,key:employee?employeeKey(employee):undefined,
  catalog,priorCatalog,priorReady:ready(prior)}),[actual,historical,kind,employee,catalog,priorCatalog,prior.status]);
 const visible=kind==="category"?selectCategories(data.map(r=>r.name),selection):data.map(r=>r.name);
 const filtered=visible.map(name=>data.find(r=>r.name===name)).filter(Boolean);
 return <section className="card fm-so-family">
  <SalesCardHeading icon={Layers3} title={title}/>
  {!ready(current)?<QueryStatus result={current} label="Consultando categorías…"/>:<>
   {!ready(prior)&&<QueryStatus result={prior} label="Consultando categorías del año anterior…"/>}
   {kind==="category"&&(categoryLinkWarning(actual,catalog)||categoryLinkWarning(historical,priorCatalog))&&<p role="status" className="fm-inline-status">Hay ventas sin ninguna asignación a categorías principales en alguna farmacia o período. Comprueba la sincronización de artículos, familias y categorías.</p>}
   <ListTable paginationScroll="table" rows={filtered} columns={[
    {key:"name",label:kind==="category"?"Categoría":"Familia",value:r=>r.name},
    metric("priorSales","PVP año anterior",euro),metric("sales","PVP actual",euro),
    changeMetric("variation","Variación (€)",euro),changeMetric("growth","Crecimiento (%)",percentage),
    metric("priorTickets","Operaciones año anterior",integer),metric("tickets","Operaciones actuales",integer),
    metric("priorAverage","Ticket medio año anterior",euro),metric("average","Ticket medio actual",euro)
   ]} rowKey={r=>r.name} defaultSort={{key:"sales",direction:"desc"}} label={title}
    emptyText="No hay ventas vinculadas en la selección" exportFileName={title}/>
  </>}
 </section>;
}
function EmployeeDetail({employee,current,prior,currentRecords,priorRecords,period,previous,comparing}){
 const key=employeeKey(employee);
 const a=current.find(r=>employeeKey(r)===key),b=prior.find(r=>employeeKey(r)===key);
 const site=rows=>summary(rows.filter(r=>String(r.pharmacyId)===String(employee.pharmacyId)));
 const currentSite=site(current),priorSite=comparing?site(prior):{},currentAll=summary(current),priorAll=comparing?summary(prior):{};
 const rows=[
  ["PVP con descuento del empleado",a?.sales,b?.sales,euro],
  ["Ticket medio empleado",a?.average,b?.average,euro],
  ["Ticket medio farmacia",currentSite.average,priorSite.average,euro],
  ["Ticket medio selección de farmacias",currentAll.average,priorAll.average,euro],
  ["Operaciones del empleado",a?.tickets,b?.tickets,integer],
  ["Operaciones de la farmacia",currentSite.tickets,priorSite.tickets,integer],
  ["Unidades por ticket",a?.unitsPerTicket,b?.unitsPerTicket,decimal]
 ].map(([label,actual,prior,format])=>({label,actual:actual??null,prior:prior??null,variation:difference(actual,prior),growth:growth(actual,prior),format}));
 const [evolutionMetric,setEvolutionMetric]=useState("average");
 const measures={average:["Ticket medio",euro],sales:["PVP con descuento",euro],tickets:["Operaciones",integer]};
 const [chartTitle,chartFormat]=measures[evolutionMetric];
 const evolution=employeeEvolution(currentRecords,priorRecords,period,key,evolutionMetric);
 return <>
  <section className="card fm-so-family">
   <SalesCardHeading icon={UserRound} title={employee.name+" · "+employee.pharmacy}/>
   <ListTable paginationScroll="table" rows={rows} columns={[
    {key:"label",label:"Indicador",value:r=>r.label},
    {key:"prior",label:"Año anterior",value:r=>r.prior,render:r=>display(r.prior,r.format)},
    {key:"actual",label:"Período seleccionado",value:r=>r.actual,render:r=>display(r.actual,r.format)},
    {key:"variation",label:"Variación",value:r=>r.variation,render:r=>sign(r.variation,r.format)},
    changeMetric("growth","Variación (%)",percentage)
   ]} rowKey={r=>r.label} label="Comparativa individual" exportFileName="Comparativa empleado"/>
   <small>Comparativa: {previous.from} a {previous.to}</small>
  </section>
  <section className="card fm-so-family">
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
  </section>
 </>;
}
function CategoryMatrix({records,catalog,selection,setSelection,onlyCurrent,currentKeys}){
 const {families,rows}=useMemo(()=>categoryMatrix(records,"category",catalog),[records,catalog]);
 const visible=selectCategories(families,selection);
 const cohort=onlyCurrent?rows.filter(r=>currentKeys.has(employeeKey(r))):rows;
 const ranks=useMemo(()=>categoryRanks(cohort,families),[cohort,families]);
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
 if(!families.length)return <p className="fm-so-status">No hay categorías comerciales activas de nivel 1 para las farmacias seleccionadas.</p>;
 return <>
  {categoryLinkWarning(records,catalog)&&<p role="status" className="fm-inline-status">Hay ventas, pero no se ha encontrado ninguna asignación a categorías principales en alguna farmacia. Revisa la importación de categorías, ArticuCat y familias.</p>}
  <div className="fm-employee-matrix-controls">
   <CategoryPicker options={families} selection={selection} setSelection={setSelection}/>
   <div className="fm-employee-rank-legend" aria-label="Puestos por categoría">
    {[1,2,3].map(n=><span key={n} className={"fm-employee-rank-"+n}>{n}º puesto</span>)}
   </div>
  </div>
  <ListTable paginationScroll="table" rows={cohort} columns={cols} rowKey={employeeKey}
   pageSizes={[10,25,50,100,0]} tableClass="fm-employee-category-matrix" defaultSort={{key:visible.length?"category:"+visible[0]:"name",direction:visible.length?"desc":"asc"}}
   label="Ventas por empleado y categoría" exportFileName="Ventas por empleado y categoría"/>
  <small>0 €: sin ventas vinculadas; —: importe desconocido, categoría no disponible o falta de asignaciones en la farmacia. Las columnas no deben sumarse.</small>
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
 const [categorySelectionState,setCategorySelection]=useState([]),[individualKind,setIndividualKind]=useState("category");
 const comparison=useSalesOverviewData("rendimiento-empleados-mensual",{
  clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)
 });
 const categories=useSalesOverviewData("rendimiento-empleados-categorias",{
  clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)
 });
 const priorCategories=useSalesOverviewData("rendimiento-empleados-categorias",{
  clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)&&["ready","error"].includes(categories.status)
 });
 const detail=useSalesOverviewData("rendimiento-empleados-detalle",{
  clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)&&individualKind==="family"
 });
 const priorDetail=useSalesOverviewData("rendimiento-empleados-detalle",{
  clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:ready(result)&&individualKind==="family"&&["ready","error"].includes(detail.status)
 });
 const matrixResult=matrixPeriod==="current"?categories:priorCategories;
 const records=recordsOf(result),priorRecords=recordsOf(comparison);
 const rows=useMemo(()=>employeeTotals(records),[records]);
 const priorRows=useMemo(()=>employeeTotals(priorRecords),[priorRecords]);
 const currentKeys=useMemo(()=>new Set(rows.map(employeeKey)),[rows]);
 const tableRows=useMemo(()=>compareEmployees(rows,priorRows,onlyCurrent),[rows,priorRows,onlyCurrent]);
 const [selected,select]=useState("");
 const employees=tableRows.filter(r=>String(r.sellerId??"").trim())
  .sort((a,b)=>a.name.localeCompare(b.name,"es")||a.pharmacy.localeCompare(b.pharmacy,"es"));
 const employee=employees.find(r=>employeeKey(r)===selected)||employees[0];
 const totals=summary(rows),priorTotals=ready(comparison)?summary(priorRows):{};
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
   onCustomFromChange={v=>dates(v,to)} onCustomToChange={v=>dates(from,v)}/>
  {!period.valid?<p role="alert">{period.reason}</p>:
   result.status==="error"?<p className="fm-so-status fm-so-error" role="alert">{result.error}</p>:
   result.status==="loading"?<p className="fm-so-status" role="status">{result.message||"Consultando tickets por empleado…"}</p>:
   <>
    <div className="fm-demo-kpis">{indicators.map(col=>
     <div key={col.key} className="card fm-demo-kpi"><span>{col.label}</span>
      <KpiValue loading={false} label={col.label} value={col.render(totals)}/>
      {ready(comparison)&&<small className="fm-kpi-caption">Ref. {col.render(priorTotals)} · {sign(growth(totals[col.key],priorTotals[col.key]),percentage)}</small>}
     </div>)}</div>
    <section className="card fm-so-family">
     <SalesCardHeading icon={Users} title="Ventas y ticket medio por empleado y farmacia"/>
     <div className="fm-so-controls">
      <div className="fm-so-segment" role="group" aria-label="Vendedores">
       <button type="button" className={!onlyCurrent?"is-active":""} aria-pressed={!onlyCurrent} onClick={()=>setOnlyCurrent(false)}>Todos</button>
       <button type="button" className={onlyCurrent?"is-active":""} aria-pressed={onlyCurrent} onClick={()=>setOnlyCurrent(true)}>Con actividad actual</button>
      </div>
     </div>
     {totals.sales==null&&<p role="status" className="fm-inline-status">Faltan importes PVP históricos. Los valores incompletos se muestran con un guion.</p>}
     {!ready(comparison)&&<QueryStatus result={comparison} label="Consultando datos del año anterior…"/>}
     <ListTable paginationScroll="table" rows={tableRows} columns={comparisonColumns()} rowKey={employeeKey} onRowClick={r=>select(employeeKey(r))}
      defaultSort={{key:"sales",direction:"desc"}} summaryRow={comparisonSummary} label="Ventas y ticket medio por empleado"
      exportFileName="Rendimiento de empleados"/>
    </section>
    <section className="card fm-so-family">
     <SalesCardHeading icon={Table2} title="Ventas por empleado y categoría"/>
     <div className="fm-so-segment fm-employee-period" role="group" aria-label="Período de la matriz">
      <button type="button" aria-pressed={matrixPeriod==="current"} className={matrixPeriod==="current"?"is-active":""} onClick={()=>setMatrixPeriod("current")}>Período seleccionado</button>
      <button type="button" aria-pressed={matrixPeriod==="previous"} className={matrixPeriod==="previous"?"is-active":""} onClick={()=>setMatrixPeriod("previous")}>Año anterior</button>
     </div>
     {!ready(matrixResult)?<QueryStatus result={matrixResult} label="Consultando categorías importadas…"/>:
      <CategoryMatrix records={recordsOf(matrixResult)} catalog={matrixResult.data?.categories} selection={categorySelectionState} setSelection={setCategorySelection} onlyCurrent={onlyCurrent} currentKeys={currentKeys}/>}
    </section>
    <CategoryComparison current={categories} prior={priorCategories} selection={categorySelectionState} title="Crecimiento por categoría"/>
    <section className="card fm-so-family">
     <SalesCardHeading icon={UserRound} title="Informe individual"/>
     <div className="fm-employee-individual-filter">
      <label className="fm-unified-filter"><span>Empleado</span><select value={employee?employeeKey(employee):""} onChange={e=>select(e.target.value)}>
       {employees.map(r=><option key={employeeKey(r)} value={employeeKey(r)}>{r.name} · {r.pharmacy}</option>)}
      </select></label>
      <label className="fm-unified-filter"><span>Desglose</span><select value={individualKind} onChange={e=>setIndividualKind(e.target.value)}>
       <option value="category">Categorías importadas</option>
       <option value="family">Familias</option>
      </select></label>
     </div>
    </section>
    {employee&&<>
     <EmployeeDetail employee={employee} current={rows} prior={priorRows} currentRecords={records}
      priorRecords={priorRecords} period={period} previous={previous} comparing={ready(comparison)}/>
     <CategoryComparison current={individualKind==="category"?categories:detail}
      prior={individualKind==="category"?priorCategories:priorDetail} employee={employee} kind={individualKind}
      selection={categorySelectionState} title={individualKind==="category"?"Comparativa individual por categoría":"Comparativa individual por familia"}/>
    </>}
   </>}
 </div>;
}
