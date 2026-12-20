// Catálogo autorizado del menú SPA. Cada ruta tiene un módulo de plan y
// una asignación individual opcional. NULL en BD hereda los permisos históricos.
// Las pantallas documentales y rutas avanzadas siguen autorizadas por URL, pero
// no se muestran en el editor: aquí solo aparece la navegación operativa actual.
// Mantener el catálogo completo evita revocar permisos históricos al editar perfiles.
export const PROFILE_EDITOR_SECTION_IDS=new Set([
 "dashboard","ventas","compras","compras-preparador","stock",
 "stock-sin-recepciones","stock-transferidor","picking-list","proveedores","genericos",
 "promociones","promociones-objetivos","seguimiento-global","acciones",
 "oportunidades-seguimiento","mi-trabajo","alertas","rentabilidad","auditoria"
]);
export const USER_SECTIONS=[
 ["dashboard","Inicio","dashboard"],
 ["ventas","Ventas (resumen)","ventas"],
 ["ventas-tickets","Tickets","ventas"],
 ["ventas-devoluciones","Devoluciones y anulaciones","ventas"],
 ["compras","Compras (resumen)","compras"],
 ["compras-recepciones","Recepciones completas","compras"],
 ["compras-preparador","Preparador de pedidos","compras"],
 ["compras-pendientes","Pendientes de asignar","compras"],
 ["compras-pedidos","Pedidos preparados","compras"],
 ["compras-devoluciones","Devoluciones a proveedores","compras"],
 ["reposicion","Reposición","reposicion"],
 ["stock","Stock (resumen)","stock"],
 ["stock-historico","Histórico de stock","stock"],
 ["stock-sin-recepciones","Stock sin recepciones","stock"],
 ["stock-traspasos","Traspasos entre farmacias","stock"],
 ["stock-transferidor","Transferidor","stock"],
 ["picking-list","Picking List","stock"],
 ["productos","Productos","stock"],
 ["proveedores","Proveedores","proveedores"],
 ["proveedores-condiciones","Análisis de proveedores","proveedores"],
 ["genericos","Genéricos","genericos"],
 ["rentabilidad","Rentabilidad","rentabilidad"],
 ["rentabilidad-segmentos","Por familia","rentabilidad"],
 ["rentabilidad-retorno","Ahorro verificado","rentabilidad"],
 ["informes","Informes","informes"],
 ["promociones","Promociones","promociones"],
 ["seguimiento-global","Seguimiento","promociones"],
 ["promociones-objetivos","Nueva campaña","promociones"],
 ["acciones","Trabajo y ahorro","acciones"],
 ["oportunidades-seguimiento","Oportunidades","acciones"],
 ["alertas","Alertas","acciones"],
 ["mi-trabajo","Mis tareas","acciones"],
 ["auditoria","Auditoría","auditoria"]
].map(([id,name,module])=>({id,name,module,
 profileVisible:PROFILE_EDITOR_SECTION_IDS.has(id),
 // Estas rutas todavía utilizan ModuloDemo en la SPA.
 demo:new Set(["dashboard","ventas","compras","stock","reposicion",
   "acciones","informes"]).has(id)
}));
const byId=new Map(USER_SECTIONS.map(s=>[s.id,s]));
// Todas las secciones, incluido el directorio de proveedores, requieren
// módulo habilitado y concesión individual cuando las secciones están definidas.
export function effectiveUserSections(modules,selected,superadmin=false,role=""){
 const grants=Array.isArray(selected)?new Set(selected):null;
 return Object.fromEntries(USER_SECTIONS.map(s=>[s.id,
  Boolean(modules?.[s.module])&&(superadmin||
   (s.id==="stock-transferidor"?grants!==null&&grants.has(s.id):
    grants===null||grants.has(s.id)||
    // Los gestores que solo tenían Análisis de proveedores conservan acceso
    // al maestro unificado al sustituir la antigua pantalla.
    (role==="gestor"&&s.id==="proveedores"&&grants.has("proveedores-condiciones"))||
    // El resumen de ventas sustituye la antigua visualización en Inicio/Tickets:
    // solo para gestores y siempre dentro del módulo de Ventas contratado.
    (role==="gestor"&&s.id==="ventas"&&
     (grants.has("dashboard")||grants.has("ventas-tickets")))))]));
}
export function validateSectionGrants(sections,modules){
 if(!Array.isArray(sections)||sections.length>USER_SECTIONS.length)return null;
 const result=new Set();
 for(const id of sections){
  const section=byId.get(id);
  if(!section||!modules?.[section.module]||result.has(id))return null;
  result.add(id);
 }
 return [...result];
}
export function requestSections(req){
 const path=String(req.path||req.originalUrl?.split("?")[0]||"");
 const screen=path.match(/^\/api\/analytics\/pantallas\/([^/]+)/)?.[1];
 if(screen&&byId.has(screen))return [screen];
 if(path.startsWith("/api/analytics/ventas/laboratorios"))return ["ventas"];
 if(path.startsWith("/api/analytics/rentabilidad/"))return ["rentabilidad"];
 if(path.startsWith("/api/tenant/abonos-laboratorio"))return ["seguimiento-global"];
 if(path.startsWith("/api/ventas/objetivos/"))return ["promociones-objetivos"];
 if(path==="/api/ventas/detalle")return ["seguimiento-global","promociones-objetivos"];
 if(path.startsWith("/api/analytics/stock/sin-recepciones"))return ["stock-sin-recepciones"];
 if(path.startsWith("/api/analytics/stock/transferidor"))return ["stock-transferidor"];
 if(path.startsWith("/api/analytics/stock/traspasos"))return ["stock-traspasos"];
 if(path.startsWith("/api/picking-list/"))return ["picking-list"];
 if(path.startsWith("/api/tenant/proveedores/traspasos-salidas"))return ["stock-traspasos"];
 if(path.startsWith("/api/tenant/proveedores-unificados")||path.startsWith("/api/tenant/proveedor-documento-categorias"))return ["proveedores"];
 if(path.startsWith("/api/analytics/pedidos/"))return ["compras-preparador","compras-pendientes","compras-pedidos"];
 return [];
}
