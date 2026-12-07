import React,{useEffect,useState} from "react";
import {ArrowLeft,CheckCircle2,Copy,Plus} from "lucide-react";
import SortableDataTable from "./SortableDataTable.jsx";
import {LoadingPanel,LoadingStatus} from "./LoadingState.jsx";
import "./moduleDemo.css";
import "./perfiles.css";
const newUser=()=>({email:"",name:"",profileId:"",pharmacies:[],active:true,authType:"google"});
async function api(path,options={}){
 const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options,
  headers:{"Content-Type":"application/json",...options.headers}});
 const json=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(json.error||"No se pudo guardar la configuración");
 return json;
}
export default function EquipoPerfiles({client,pharmacies=[],managerRole="administrador"}){
 const [users,setUsers]=useState([]),[profiles,setProfiles]=useState([]),
  [form,setForm]=useState(newUser),[editing,setEditing]=useState(""),
  [view,setView]=useState("list"),[copySource,setCopySource]=useState(""),[loading,setLoading]=useState(true),
  [busy,setBusy]=useState(false),[sending,setSending]=useState(""),
  [feedback,setFeedback]=useState("");
 const headers={"X-Farmetrica-Cliente":client};
 const selectable=profiles.filter(p=>p.key!=="superadministrador"&&
  (managerRole!=="gestor"||["farmacia","colaborador"].includes(p.baseRole)&&!p.permissions?.auditoria?.includes("ver")));
 const initialProfile=selectable.find(p=>p.key==="farmacia")||selectable[0];
 async function refresh(){
  const [people,allProfiles]=await Promise.all([
   api("/api/tenant/usuarios",{headers}),api("/api/tenant/perfiles",{headers})
  ]);
  setUsers(Array.isArray(people)?people:[]);
  setProfiles(Array.isArray(allProfiles)?allProfiles:[]);
 }
 useEffect(()=>{
  let valid=true;setLoading(true);setFeedback("");setEditing("");setForm(newUser());
  refresh().catch(e=>{if(valid)setFeedback(e.message)}).finally(()=>{if(valid)setLoading(false)});
  return ()=>{valid=false};
 },[client]);
 function reset(){
  setForm({...newUser(),profileId:String(initialProfile?.profileId||"")});
  setEditing("");setCopySource("");setView("list");
 }
 function createUser(source){
  reset();setFeedback("");setView("create");
  if(source){
   setCopySource(source.email);
   setForm({...newUser(),profileId:String(source.profileId),pharmacies:(source.pharmacies||[]).map(String)});
  }
 }
 function editUser(user){
  setForm({email:user.email,name:user.name||"",profileId:String(user.profileId||""),
   pharmacies:(user.pharmacies||[]).map(String),active:Boolean(user.active),
   authType:user.authType==="interno"?"local":user.authType});
  setView("edit");setEditing(user.email);setCopySource("");setFeedback("");
 }
 function copyFrom(email){
  setCopySource(email);
  const origin=users.find(u=>u.email===email);
  if(origin)setForm(previous=>({...previous,profileId:String(origin.profileId||""),
   pharmacies:(origin.pharmacies||[]).map(String)}));
 }
 async function save(event){
  event.preventDefault();setBusy(true);setFeedback("");
  try{
   const saved=await api("/api/tenant/usuarios",{method:"PUT",headers,
    body:JSON.stringify({...form,mode:view,profileId:Number(form.profileId||initialProfile?.profileId)})});
   await refresh();reset();
   setFeedback(saved.invitationRequired?
    saved.invitationSent?
     "Usuario guardado. Se envió un enlace para crear la contraseña.":
     saved.invitationMessage||"Usuario guardado. Reenvía la invitación desde el listado.":
    "Usuario guardado con su perfil y farmacias.");
  }catch(e){setFeedback(e.message)}finally{setBusy(false);}
 }
 async function removeUser(user){
  if(!window.confirm(`¿Eliminar a ${user.email} de este cliente? Perderá el acceso a sus farmacias.`))return;
  setBusy(true);setFeedback("");
  try{
   await api("/api/tenant/usuarios/"+encodeURIComponent(user.email),{method:"DELETE",headers});
   setUsers(previous=>previous.filter(item=>item.email!==user.email));
   setFeedback("Usuario eliminado de este cliente.");
  }catch(e){setFeedback(e.message)}finally{setBusy(false)}
 }
 async function resend(email){
  setSending(email);setFeedback("");
  try{
   const result=await api("/api/tenant/usuarios/"+encodeURIComponent(email)+"/invitar",
    {method:"POST",headers});
   setFeedback(result.message||"Invitación enviada.");
  }catch(e){setFeedback(e.message)}finally{setSending("");}
 }
 const selected=profiles.find(p=>String(p.profileId)===String(form.profileId));
 const allPharmaciesRole=["gestor","administrador"].includes(selected?.baseRole);
 return <div className="fm-management">
  {view!=="list"&&<button type="button" className="btn btn-secondary" disabled={busy}
   onClick={()=>{reset();setFeedback("")}}><ArrowLeft size={16}/> Volver a usuarios</button>}
  <div className="page-header"><h1>{view==="list"?"Usuarios":editing?"Editar usuario":"Nuevo usuario"}</h1>
   {view==="list"&&<button className="btn btn-primary" disabled={loading||busy||!selectable.length}
    onClick={()=>createUser()}><Plus size={16}/> Crear nuevo usuario</button>}</div>
  {feedback&&<div className="fm-manage-feedback" role="status">{feedback}</div>}
  {view!=="list"?<section className="card fm-manage-client">
   <form className="fm-manage-form" onSubmit={save}>
    <label>Correo electrónico
     <input type="email" required maxLength={254} autoComplete="off"
      disabled={Boolean(editing)} value={form.email}
      onChange={e=>setForm(v=>({...v,email:e.target.value.toLowerCase().trim()}))}
      placeholder="usuario@farmacia.es"/></label>
    <label>Nombre y apellidos
     <input maxLength={150} value={form.name}
      onChange={e=>setForm(v=>({...v,name:e.target.value}))}
      placeholder="Nombre y apellidos"/></label>
    <div className="fm-manage-wide fm-auth-method-field">
     <strong>Método de acceso</strong>
     <div className="fm-auth-methods" role="radiogroup" aria-label="Método de acceso">
      {["google","local"].map(type=><label key={type}
       className={"fm-auth-method"+(form.authType===type?" selected":"")}>
       <input type="radio" name="authType" checked={form.authType===type}
        onChange={()=>setForm(v=>({...v,authType:type}))}/>
       <span>{type==="google"?"Google":"Correo y contraseña"}</span>
      </label>)}
     </div>
    </div>
    <label>Perfil
     <select required value={form.profileId||String(initialProfile?.profileId||"")}
      onChange={e=>setForm(v=>({...v,profileId:e.target.value}))}>
      <option value="">Seleccionar perfil…</option>
      {profiles.filter(p=>selectable.some(item=>item.profileId===p.profileId)||
       (editing&&String(p.profileId)===String(form.profileId)))
       .map(p=><option value={String(p.profileId)} key={p.profileId}>{p.name}</option>)}
     </select>
    </label>
    <label>Estado
     <select value={String(form.active)}
      onChange={e=>setForm(v=>({...v,active:e.target.value==="true"}))}>
      <option value="true">Activo</option><option value="false">Bloqueado en este cliente</option>
     </select>
    </label>
    {selected&&<p className="fm-manage-wide fm-profile-hint">
     Hereda automáticamente las pantallas y las operaciones de «{selected.name}».
     {allPharmaciesRole?" Este perfil tiene acceso a todas las farmacias del cliente.":""}
    </p>}
    {!allPharmaciesRole&&<div className="fm-manage-wide">
     <strong>Farmacias autorizadas</strong>
     <div className="fm-manage-checkboxes">
      {pharmacies.map(p=><label key={p.id}>
       <input type="checkbox" checked={form.pharmacies.includes(String(p.id))}
        onChange={e=>setForm(v=>({...v,pharmacies:e.target.checked?
         [...v.pharmacies,String(p.id)]:v.pharmacies.filter(id=>id!==String(p.id))}))}/>
       {p.name}</label>)}
     </div>
    </div>}
    <div className="fm-manage-wide">
     <label>Copiar perfil y farmacias de otro usuario (opcional)
      <select value={copySource} onChange={e=>copyFrom(e.target.value)}>
       <option value="">Seleccionar usuario…</option>
       {users.filter(u=>u.email!==form.email&&selectable.some(p=>
        String(p.profileId)===String(u.profileId)))
        .map(u=><option value={u.email} key={u.email}>{u.name||u.email} · {u.email}</option>)}
      </select>
     </label>
    </div>
    <div className="fm-manage-wide" style={{display:"flex",gap:10,flexWrap:"wrap"}}>
     <button className="btn btn-primary" type="submit" disabled={busy||loading||!profiles.length}>
      <CheckCircle2 size={16}/>{busy?"Guardando…":editing?"Guardar cambios":"Crear usuario"}</button>
     <button type="button" className="btn btn-secondary" disabled={busy}
      onClick={()=>{reset();setFeedback("")}}>Cancelar</button>
    </div>
   </form>
  </section>:<section className="card fm-manage-client">
   <div className="section-heading"><h2>Usuarios asignados</h2>
    <span>{loading?<LoadingStatus compact label="Cargando equipo…"/>:users.length+" personas"}</span></div>
   {loading?<LoadingPanel kind="table" label="Consultando usuarios y perfiles…"/>:
    <SortableDataTable label="usuarios" headers={["Correo","Acceso","Perfil","Farmacias","Estado","Acciones"]}
     rows={users.map(u=>[
      <div key={u.email}><strong>{u.name||u.email}</strong>
       <div style={{fontSize:12,color:"#748b7c"}}>{u.email}</div></div>,
      u.authType==="google"?"Google":"Correo y contraseña",
      u.profileName||"Sin perfil asignado",
      ["administrador","gestor"].includes(u.role)?"Todas":
       (u.pharmacies||[]).map(id=>pharmacies.find(p=>String(p.id)===String(id))?.name||id).join(", ")||"—",
      u.active?"Activo":"Bloqueado",
      <div key={u.email+"actions"} style={{display:"flex",gap:7,flexWrap:"wrap"}}>
       <button className="btn btn-secondary btn-sm" type="button" disabled={busy}
        onClick={()=>editUser(u)}>Editar</button>
       {selectable.some(p=>String(p.profileId)===String(u.profileId))&&
        <button className="btn btn-secondary btn-sm" type="button" disabled={busy}
         onClick={()=>createUser(u)}><Copy size={14}/> Usar perfil</button>}
       {u.canDelete&&<button className="btn btn-secondary btn-sm" type="button" disabled={busy||Boolean(sending)}
        onClick={()=>removeUser(u)}>Eliminar</button>}
       {u.authType!=="google"&&u.active&&<button className="btn btn-secondary btn-sm"
        type="button" disabled={Boolean(sending)} onClick={()=>resend(u.email)}>
        {sending===u.email?"Enviando…":"Reenviar invitación"}</button>}
      </div>
     ])}/>}
   {!loading&&!users.length&&<p>No hay usuarios asignados.</p>}
  </section>}
 </div>;
}
