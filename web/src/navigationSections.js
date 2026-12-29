import {readSettingsSection,settingsSectionUrl} from "./settingsSections.js";

// Single route manifest for the sidebar and the upper navigation. Route IDs
// retain their existing authorization checks; groups never grant permissions.
export const SETTINGS_VIEWS=["general","compras","transferidor","genericos","picking-list"];
export const PROFIT_VIEWS={"rentabilidad":"resumen","rentabilidad-categorias":"productos","rentabilidad-detalle-ventas":"ventas"};
export const WORK_VIEWS={"acciones":"oportunidades-seguimiento","oportunidades-seguimiento":"oportunidades-seguimiento","mi-trabajo":"mi-trabajo","alertas":"alertas","rentabilidad-retorno":"rentabilidad-retorno","resumen-email":"resumen-email"};
export const NAVIGATION_GROUPS=[
 {id:"dashboard",label:"Inicio",tabs:[["dashboard","Inicio"]]},
 {id:"ventas",label:"Facturación global",tabs:[["ventas","Resumen de ventas"],["ventas-tickets","Tickets"],["ventas-devoluciones","Devoluciones y anulaciones"],["ventas-sell-out","Sell out"],["ventas-empleados","Rendimiento de empleados"]]},
 {id:"ventas-laboratorios",label:"Análisis por laboratorio",tabs:[["ventas-laboratorios","Análisis por laboratorio"]]},
 {id:"compras",label:"Compras",tabs:[["compras","Resumen"],["compras-preparador","Preparador de pedidos"],["compras-historial","Historial de pedidos"],["compras-recepciones","Recepciones completas"],["compras-pendientes","Pendientes de asignar"],["compras-pedidos","Pedidos preparados"],["reposicion","Reposición"],["compras-devoluciones","Devoluciones a proveedores"]]},
 {id:"stock",label:"Stock",tabs:[["stock","Resumen"],["stock-consulta","Consulta de stocks"],["stock-historico","Histórico de stock"],["stock-sin-recepciones","Stock sin recepciones"],["stock-inmovilizado","Stock inmovilizado"],["stock-transferidor","Transferidor"],["stock-traspasos","Traspasos entre farmacias"],["picking-list","Picking List"],["productos","Productos"]]},
 {id:"proveedores",label:"Proveedores",tabs:[["proveedores","Proveedores"]]},
 {id:"genericos",label:"Genéricos",tabs:[["genericos","Genéricos"]]},
 {id:"rentabilidad",label:"Rentabilidad",tabs:[["rentabilidad","Resumen"],["rentabilidad-categorias","Productos y categorías"],["rentabilidad-detalle-ventas","Detalle de ventas"],["rentabilidad-segmentos","Por familia"],["informes","Informes"]]},
 {id:"promociones",label:"Promociones",tabs:[["promociones","Promociones"],["seguimiento-global","Seguimiento"],["promociones-abonos","Abonos"],["promociones-objetivos","Nueva campaña"]]},
 {id:"acciones",label:"Trabajo y ahorro",tabs:[["acciones","Oportunidades"],["mi-trabajo","Mis tareas"],["alertas","Alertas"],["rentabilidad-retorno","Ahorro verificado"],["resumen-email","Correos"],["alertas-inteligentes","Alertas inteligentes"]]},
 {id:"auditoria",label:"Auditoría",tabs:[["auditoria","Auditoría"]]},
 {id:"configuracion",label:"Configuración",tabs:[["farmacias","Farmacias"],["usuarios","Usuarios"],["perfiles","Perfiles"],["familias-maestro","Maestro de familias"],["estado","Estado"],["ajustes","Ajustes"],["ajustes-general","General"],["ajustes-compras","Ajustes de compras"],["ajustes-transferidor","Ajustes del transferidor"],["ajustes-genericos","Política de precios"],["ajustes-picking-list","Ajustes Picking List"]]},
 {id:"administracion",label:"Administración",tabs:[["clientes","Clientes"],["fuentes","Fuentes de datos"],["solicitudes","Solicitudes"],["accesos","Accesos"]]}
];
export const canonicalTab=page=>page==="oportunidades-seguimiento"?"acciones":page;
export const groupForPage=page=>NAVIGATION_GROUPS.find(g=>g.tabs.some(([id])=>id===canonicalTab(page)))||null;
export const availableTabs=(group,canAccess)=>group.tabs.filter(([id])=>canAccess(id));
export const availableGroups=canAccess=>NAVIGATION_GROUPS.map(group=>({...group,visibleTabs:availableTabs(group,canAccess)})).filter(g=>g.visibleTabs.length);
export const defaultGroupPage=(group,canAccess)=>group?availableTabs(group,canAccess)[0]?.[0]||null:null;
// Nunca elegir una ruta no autorizada como fallback al iniciar sesión.
export function startupDestination(page,group,firstPage,canAccess){
 if(canAccess(page))return page;
 if(settingsViewForPage(page)&&canAccess("ajustes"))return "ajustes";
 const sibling=group?.id===page?defaultGroupPage(group,canAccess):null;
 return sibling||(firstPage&&canAccess(firstPage)?firstPage:null);
}
export function settingsViewForPage(page){const view=page.startsWith("ajustes-")?page.slice(8):null;return SETTINGS_VIEWS.includes(view)?view:null;}
export function settingsPageFromSearch(search){const section=readSettingsSection(search);return section?"ajustes-"+section:"ajustes";}
export function navigationUrl(page){
 const settings=settingsViewForPage(page);
 return settings?settingsSectionUrl(settings):page==="seguimiento-global"?"/promociones/seguimiento":page==="promociones-objetivos"?"/promociones/nueva":page==="promociones-abonos"?"/promociones/abonos":"/"+page;
}
