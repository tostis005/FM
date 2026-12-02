import React from "react";
import "./loadingState.css";

// Una única pantalla de arranque a pantalla completa: sin tarjetas o paneles superpuestos.
// Su marcado replica el HTML inicial para evitar saltos al hidratar la aplicación.
export function StartupScreen({error="",pendingPermissions=false,onSignOut,clients=[],onSelectClient}){
 const failed=Boolean(error),finished=failed||pendingPermissions;
 return <main className="fm-startup-screen"
  aria-label={pendingPermissions?"Acceso pendiente de permisos":failed?"Error al iniciar Farmetrica":"Iniciando Farmetrica"}>
  <div className="fm-startup-body" role={finished?"alert":"status"} aria-live={finished?"assertive":"polite"}>
   <span className="fm-startup-mark"><img src="/brand-logo.webp?v=4" alt=""/></span>
   <span className="fm-startup-name">FARMETRICA</span>
   <h1 className="fm-startup-title">{pendingPermissions?"Acceso pendiente de permisos":failed?"No hemos podido iniciar tu sesión":"Preparando tu espacio"}</h1>
   <p className="fm-startup-description">
    {pendingPermissions?"Tu sesión está iniciada, pero todavía no tienes ninguna sección disponible en este cliente. Contacta con tu administrador para que revise tu perfil y tus permisos.":
     failed?error:"Estamos verificando tu sesión y preparando tu información."}</p>
   {pendingPermissions&&failed&&<p className="fm-startup-description">{error}</p>}
   {finished?<button className="fm-startup-retry" type="button"
    onClick={()=>window.location.reload()}>{pendingPermissions?"Comprobar permisos":"Reintentar"}</button>:
    <span className="fm-startup-spinner" aria-hidden="true"/>}
   {pendingPermissions&&clients.length>0&&<select className="fm-startup-retry" aria-label="Cambiar de cliente" value=""
    onChange={e=>onSelectClient?.(e.target.value)}>
    <option value="" disabled>Cambiar de cliente</option>
    {clients.map(c=><option key={c.slug} value={c.slug}>{c.name}</option>)}
   </select>}
   {finished&&onSignOut&&<button className="fm-startup-retry" style={{marginTop:10}} type="button"
    onClick={onSignOut}>Cerrar sesión</button>}
  </div>
  <span className="fm-startup-footnote">Inteligencia para tu farmacia</span>
 </main>;
}

// Estados explícitos sin representar cifras ficticias mientras llega la respuesta.
export function LoadingStatus({label="Cargando datos…",compact=false}){
 return <div className={"fm-load-status "+(compact?"fm-load-compact":"")} role="status" aria-live="polite">
   <span className="fm-load-spinner" aria-hidden="true"/>
   <span>{label}</span>
 </div>;
}
// Una misma estructura en todos los KPI: ni el texto ni el indicador se desplazan
// entre "cargando" y "valor", incluso cuando el mensaje ocupa dos líneas.
export function KpiValue({loading=false,value,loadingText="Cargando…",label=""}){
 return <strong className="fm-kpi-value" aria-busy={loading}>
  {loading?<span className="fm-kpi-spinner" role="status" aria-label={label?("Cargando "+label):loadingText}>
   <span className="fm-load-spinner" aria-hidden="true"/>
   <span className="fm-kpi-loading-label">{loadingText}</span>
  </span>:value}
 </strong>;
}
export function SkeletonLine({width="100%",height="14px"}){
 return <span className="fm-skeleton" aria-hidden="true" style={{width,height}}/>;
}
export function SkeletonKpis({count=4}){
 return <div className="fm-skeleton-kpis" role="status" aria-label="Cargando indicadores">
  {Array.from({length:count},(_,i)=><div className="card fm-skeleton-kpi" key={i}>
   <SkeletonLine width="60%" height="12px"/><SkeletonLine width="72%" height="29px"/>
  </div>)}
 </div>;
}
export function LoadingPanel({kind="table",label="Cargando datos…",rows=4}){
 return <div className={"fm-loading-panel fm-loading-"+kind} role="status" aria-label={label}>
   <LoadingStatus label={label}/>
   {kind==="chart"?<div className="fm-skeleton-chart" aria-hidden="true">
    {[40,74,53,88,61,70,42,82].map((height,i)=><span className="fm-skeleton" key={i} style={{height:height+"%"}}/>)}
   </div>:<div className="fm-skeleton-rows" aria-hidden="true">
    {Array.from({length:rows},(_,i)=><div className="fm-skeleton-row" key={i}>
      <SkeletonLine width={i%2?"33%":"27%"}/><SkeletonLine width="23%"/><SkeletonLine width="13%"/>
    </div>)}
   </div>}
 </div>;
}
export function LoadingFrame({loading=false,label="Actualizando datos…",children,className=""}){
 return <div className={"fm-loading-frame "+className+(loading?" fm-is-loading":"")}
   aria-busy={loading} >
   {children}
   {loading&&<div className="fm-loading-overlay"><LoadingStatus compact label={label}/></div>}
 </div>;
}
