import React,{useState,useMemo} from "react";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {useSalesOverviewData} from "./SalesOverview.jsx";
import {KpiValue} from "./LoadingState.jsx";
import ListTable from "./ListTable.jsx";
import {euro,decimal,integer,percentage} from "./localeES.js";
import {employeeTotals,employeeKey,categoryMatrix,categoryRanks,employeeEvolution,previousYear,difference,summary} from "./employeePerformance.js";
import {BarChart,Bar,XAxis,YAxis,Tooltip,Legend,CartesianGrid,ResponsiveContainer} from "recharts";
import {ReportExport} from "./ReportExport.jsx";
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
 {key:"sellerId",label:"Código",value:r=>r.sellerId??""},
 {key:"pharmacy",label:"Farmacia",value:r=>r.pharmacy},
 ...indicators,metric("share","% de la farmacia",percentage)
];

function EmployeeDetail({employee,current,prior,currentRecords,priorRecords,categoryResult,period,previous,comparing}){
 const key=employeeKey(employee);
 const a=current.find(r=>employeeKey(r)===key),b=prior.find(r=>employeeKey(r)===key);
 const site=rows=>summary(rows.filter(r=>String(r.pharmacyId)===String(employee.pharmacyId)));
 const rows=[
  ["Ticket medio empleado",a?.average,b?.average,euro],
  ["Ticket medio farmacia",site(current).average,site(prior).average,euro],
  ["Ticket medio selección de farmacias",summary(current).average,summary(prior).average,euro],
  ["Operaciones del empleado",a?.tickets,b?.tickets,integer],
  ["Operaciones de la farmacia",site(current).tickets,comparing?site(prior).tickets:null,integer]
 ].map(([label,actual,prior,format])=>({label,actual:actual??null,prior:prior??null,variation:difference(actual,prior),format}));
 const evolution=employeeEvolution(currentRecords,priorRecords,period,key);
 const categories=records=>categoryMatrix(records).rows.find(r=>employeeKey(r)===key)?.categories||{};
 const ca=categories(categoryResult.data?.rows||[]),cb=categories(priorRecords);
 const families=[...new Set([...Object.keys(ca),...Object.keys(cb)])].sort((x,y)=>x.localeCompare(y,"es"));
 const detail=families.map(f=>({name:f,sales:ca[f]?.sales??null,priorSales:cb[f]?.sales??null,
  variation:difference(ca[f]?.sales,cb[f]?.sales),tickets:ca[f]?.tickets??null,
  average:ca[f]?.average??null,priorAverage:cb[f]?.average??null}));
 const display=(value,format)=>value==null?"—":format(value);
 return <>
  <section className="card fm-so-family">
   <h2>{employee.name} · {employee.pharmacy}</h2>
   <ListTable rows={rows} columns={[
    {key:"label",label:"Indicador",value:r=>r.label},
    {key:"prior",label:"Año anterior",value:r=>r.prior,render:r=>display(r.prior,r.format)},
    {key:"actual",label:"Período seleccionado",value:r=>r.actual,render:r=>display(r.actual,r.format)},
    {key:"variation",label:"Variación",value:r=>r.variation,render:r=>display(r.variation,r.format)}
   ]} rowKey={r=>r.label} label="indicadores" exportFileName="Comparativa empleado"/>
   <small>Comparativa: {previous.from} a {previous.to}</small>
   {!comparing&&<p className="fm-so-status">La comparativa histórica no está disponible todavía.</p>}
  </section>
  <section className="card fm-so-family">
   <h2>Evolución mensual del ticket medio</h2>
   <ReportExport name="Evolución mensual del ticket medio" data={()=>[
    ["Mes","Mes del año anterior","Ticket medio actual","Ticket medio año anterior"],
    ...evolution.map(r=>[r.month,r.priorMonth,r.current,r.previous])]} />
   <ResponsiveContainer width="100%" height={300}>
    <BarChart data={evolution} margin={{top:12,right:16,bottom:8,left:12}}>
     <CartesianGrid strokeDasharray="3 3" vertical={false}/>
     <XAxis dataKey="label" minTickGap={12}/><YAxis tickFormatter={v=>euro(v)} width={78}/>
     <Tooltip formatter={v=>euro(v)}/>
     <Legend/><Bar dataKey="previous" name="Año anterior" fill="#94a3b8"/>
     <Bar dataKey="current" name="Período seleccionado" fill="#197b84"/>
    </BarChart>
   </ResponsiveContainer>
  </section>
  <section className="card fm-so-family">
   <h2>Rendimiento por familia</h2>
   {categoryResult.status==="loading"?<p className="fm-so-status" role="status">{categoryResult.message||"Consultando categorías…"}</p>:
    categoryResult.status==="error"?<p className="fm-so-error" role="alert">{categoryResult.error}</p>:<ListTable rows={detail} columns={[
    {key:"name",label:"Familia",value:r=>r.name},
    metric("priorSales","Ventas año anterior",euro),metric("sales","Ventas período",euro),
    metric("variation","Variación",euro),metric("tickets","Tickets con la familia",integer),
    metric("priorAverage","Ticket medio familia año anterior",euro),
    metric("average","Ticket medio familia",euro)
   ]} rowKey={r=>r.name} defaultSort={{key:"sales",direction:"desc"}} label="familias"
    exportFileName="Rendimiento por familia"/>}
   <small>Ticket medio de familia: PVP de la familia dividido por los tickets que la contienen. Un ticket mixto cuenta en cada familia, pero una sola vez en el total general.</small>
  </section>
 </>;
}
function CategoryMatrix({records}){
 const {families,rows}=useMemo(()=>categoryMatrix(records,"category"),[records]);
 const [selected,setSelected]=useState([]);
 const active=selected.filter(f=>families.includes(f));
 const visible=active.length?families.filter(f=>active.includes(f)):families;
 const ranks=useMemo(()=>categoryRanks(rows,families),[rows,families]);
 const cols=[...columns.slice(0,3),...visible.map(f=>{
  const rank=r=>ranks.get(f)?.get(employeeKey(r));
  return {key:"category:"+f,label:f,value:r=>r.categories[f]?.sales??null,
   cellClassName:r=>rank(r)?"fm-employee-rank-"+rank(r):undefined,
   render:r=>{
    const value=r.categories[f]?.sales,place=rank(r);
    return value==null?"—":<span title={place?place+"º puesto":undefined}
     aria-label={place?euro(value)+", "+place+"º puesto":undefined}>{euro(value)}</span>;
   },align:"center",searchable:false};
 })];
 if(!families.length)return <p className="fm-so-status">No hay ventas vinculadas a categorías importadas en este período y farmacias.</p>;
 return <>
  <div className="fm-employee-matrix-controls">
   <MultiSelectFilter label="Categorías" options={families} value={active} onChange={setSelected} placeholder="Todas las categorías"/>
   <div className="fm-employee-rank-legend" aria-label="Puestos por categoría">
    {[1,2,3].map(n=><span key={n} className={"fm-employee-rank-"+n}>{n}º puesto</span>)}
   </div>
  </div>
  <ListTable rows={rows} columns={cols} rowKey={employeeKey}
   tableClass="fm-employee-category-matrix" defaultSort={{key:"name",direction:"asc"}}
   label="empleados por categoría" exportFileName="Ventas por empleado y categoría"/>
  <small>Clasificación por PVP con descuento dentro de cada categoría, para las farmacias y el período seleccionados. Los empates comparten puesto. Un artículo puede pertenecer a varias categorías, por lo que no deben sumarse sus columnas.</small>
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
 const detail=useSalesOverviewData("rendimiento-empleados-detalle",{
  clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:result.status==="ready"
 });
 const previous=previousYear(period);
 const [matrixPeriod,setMatrixPeriod]=useState("current");
 const matrixResult=useSalesOverviewData("rendimiento-empleados-categorias",{
  clientSlug,period:matrixPeriod==="current"?period:previous,pharmacyIds:form.pharmacyIds,
  reloadKey:asOf.getTime(),enabled:result.status==="ready"
 });
 const comparison=useSalesOverviewData("rendimiento-empleados-detalle",{
  clientSlug,period:previous,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime(),enabled:result.status==="ready"&&["ready","error"].includes(detail.status)
 });
 const records=detail.status==="ready"?detail.data?.rows||[]:result.data?.rows||[],priorRecords=comparison.data?.rows||[];
 const rows=useMemo(()=>employeeTotals(records),[records]);
 const priorRows=useMemo(()=>employeeTotals(priorRecords),[priorRecords]);
 const [selected,select]=useState("");
 const employees=[...new Map([...priorRows,...rows].map(r=>[employeeKey(r),r])).values()]
  .sort((a,b)=>a.name.localeCompare(b.name,"es")||a.pharmacy.localeCompare(b.pharmacy,"es"));
 const employee=employees.find(r=>employeeKey(r)===selected)||employees[0];
 const totals=summary(rows);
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
   !rows.length&&comparison.status==="ready"&&!priorRows.length?<p className="fm-so-status">No hay tickets para esta selección ni para el año anterior.</p>:<>
    <div className="fm-demo-kpis">{indicators.map(col=>
     <div key={col.key} className="card fm-demo-kpi"><span>{col.label}</span>
      <KpiValue loading={false} label={col.label} value={col.render(totals)}/>
     </div>)}</div>
    <section className="card fm-so-family">
     <h2>Ventas por empleado y farmacia</h2>
     {totals.sales==null&&<p role="status">Falta el PVP de alguna línea. Los importes y porcentajes afectados se muestran con un guion.</p>}
     <ListTable rows={rows} columns={columns} rowKey={employeeKey} onRowClick={r=>select(employeeKey(r))}
      defaultSort={{key:"sales",direction:"desc"}} summaryRow={summary}
      label="empleados" exportFileName="Rendimiento de empleados"/>
    </section>
    <section className="card fm-so-family">
     <h2>Ventas por empleado y categoría</h2>
     <label>Período <select value={matrixPeriod} onChange={e=>setMatrixPeriod(e.target.value)}>
      <option value="current">Período seleccionado</option>
      <option value="previous">Año anterior</option>
     </select></label>
     {matrixResult.status==="loading"?<p className="fm-so-status" role="status">{matrixResult.message||"Consultando categorías importadas…"}</p>:
      matrixResult.status==="error"?<p className="fm-so-error" role="alert">{matrixResult.error}</p>:
      <CategoryMatrix records={matrixResult.data?.rows||[]}/>}
    </section>
    <section className="card fm-so-family">
     <h2>Informe individual</h2>
     <label>Empleado <select value={employee?employeeKey(employee):""} onChange={e=>select(e.target.value)}>
      {employees.map(r=><option key={employeeKey(r)} value={employeeKey(r)}>{r.name} · {r.pharmacy}</option>)}
     </select></label>
     {comparison.status==="loading"&&<p role="status">Consultando el mismo período del año anterior…</p>}
     {comparison.status==="error"&&<p role="alert">{comparison.error}</p>}
    </section>
    {employee&&<EmployeeDetail employee={employee} current={rows} prior={priorRows}
     currentRecords={records} priorRecords={priorRecords} categoryResult={detail} period={period} previous={previous} comparing={comparison.status==="ready"}/>}

   </>}
 </div>;
}
