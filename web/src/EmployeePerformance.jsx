import React,{useState} from "react";
import {ReportPageHeader,ReportFilterBar} from "./ReportControls.jsx";
import {resolveSalesPeriod,SALES_PERIODS} from "./salesPeriods.js";
import {readSharedReportFilters,updateSharedReportFilters} from "./sharedReportFilters.js";
import {reconcilePharmacyIds} from "./reportFilterScopes.js";
import {useSalesOverviewData} from "./SalesOverview.jsx";
import {KpiValue} from "./LoadingState.jsx";
import ListTable from "./ListTable.jsx";
import {euro,decimal,integer,percentage} from "./localeES.js";
import {performanceRows,summary} from "./employeePerformance.js";
import "./moduleDemo.css";
import "./salesOverview.css";

const periods=SALES_PERIODS.filter(([key])=>!["all","60"].includes(key));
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

export default function EmployeePerformance({clientSlug,pharmacies}){
 const [form,setForm]=useState(()=>{
  const saved=readSharedReportFilters(clientSlug,new Set(periods.map(([id])=>id)));
  return {period:"this_month",customFrom:"",customTo:"",...saved,
   pharmacyIds:reconcilePharmacyIds(saved.pharmacyIds,pharmacies)};
 });
 const [asOf,refresh]=useState(()=>new Date());
 const zone=clientSlug==="ampedia"?"Europe/Madrid":Intl.DateTimeFormat().resolvedOptions().timeZone;
 const period=resolveSalesPeriod(form.period,asOf,{from:form.customFrom,to:form.customTo},zone);
 const result=useSalesOverviewData("rendimiento-empleados",{
  clientSlug,period,pharmacyIds:form.pharmacyIds,reloadKey:asOf.getTime()
 });
 const rows=performanceRows(result.data?.rows||[]);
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
   onPeriodChange={key=>key==="custom"?dates(from,to):change({period:key})}
   pharmacies={pharmacies} pharmacyIds={form.pharmacyIds}
   onPharmacyChange={ids=>change({pharmacyIds:reconcilePharmacyIds(ids,pharmacies)})}
   alwaysShowDates customFrom={from} customTo={to}
   onCustomFromChange={v=>dates(v,to)} onCustomToChange={v=>dates(from,v)}/>
  {!period.valid?<p role="alert">{period.reason}</p>:
   result.status==="error"?<p className="fm-so-status fm-so-error" role="alert">{result.error}</p>:
   result.status==="loading"?<p className="fm-so-status" role="status">Consultando tickets por empleado…</p>:
   !rows.length?<p className="fm-so-status">No hay tickets para esta selección.</p>:<>
    <div className="fm-demo-kpis">{indicators.map(col=>
     <div key={col.key} className="card fm-demo-kpi"><span>{col.label}</span>
      <KpiValue loading={false} label={col.label} value={col.render(totals)}/>
     </div>)}</div>
    <section className="card fm-so-family">
     <h2>Ventas por empleado y farmacia</h2>
     {totals.sales==null&&<p role="status">Falta el PVP de alguna línea. Los importes y porcentajes afectados se muestran con un guion.</p>}
     <ListTable rows={rows} columns={columns} rowKey={r=>JSON.stringify([r.pharmacyId,r.sellerId])}
      defaultSort={{key:"sales",direction:"desc"}} summaryRow={summary}
      label="empleados" exportFileName="Rendimiento de empleados"/>
    </section>
   </>}
 </div>;
}
