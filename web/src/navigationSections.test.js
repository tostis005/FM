import test from "node:test";
import assert from "node:assert/strict";
import {NAVIGATION_GROUPS,groupForPage,availableGroups,availableTabs,defaultGroupPage,navigationUrl,settingsPageFromSearch,canonicalTab,PROFIT_VIEWS,WORK_VIEWS} from "./navigationSections.js";
test("each page belongs to exactly one top-level module; ventas is flat",()=>{
 const ids=NAVIGATION_GROUPS.flatMap(g=>g.tabs.map(([id])=>id));
 assert.equal(new Set(ids).size,ids.length);
 assert.equal(groupForPage("ventas-laboratorios").id,"ventas-laboratorios");
 assert.deepEqual(groupForPage("ventas-sell-out").tabs.map(([id])=>id),["ventas","ventas-tickets","ventas-devoluciones","ventas-sell-out","ventas-empleados"]);
 assert.equal(groupForPage("stock-inmovilizado").id,"stock");
 assert.equal(groupForPage("alertas-inteligentes").id,"acciones");
 assert.equal(groupForPage("seguimiento-global").id,"promociones");
 assert.equal(groupForPage("oportunidades-seguimiento").id,"acciones");
 assert.equal(canonicalTab("oportunidades-seguimiento"),"acciones");
});
test("a child-only profile sees its module and first permitted tab, not forbidden summary",()=>{
 const allowed=id=>["compras-preparador","seguimiento-global","usuarios"].includes(id);
 assert.deepEqual(availableGroups(allowed).map(g=>g.id),["compras","promociones","configuracion"]);
 assert.deepEqual(availableTabs(groupForPage("compras"),allowed).map(([id])=>id),["compras-preparador"]);
 assert.equal(defaultGroupPage(groupForPage("compras"),allowed),"compras-preparador");
 assert.equal(defaultGroupPage(groupForPage("ventas"),allowed),null);
});
test("existing settings and promotion links retain URL compatibility",()=>{
 assert.equal(navigationUrl("seguimiento-global"),"/promociones/seguimiento");
 assert.equal(navigationUrl("promociones-objetivos"),"/promociones/nueva");
 assert.equal(navigationUrl("ajustes-picking-list"),"/ajustes?seccion=picking-list");
 assert.equal(settingsPageFromSearch("?seccion=picking-list"),"ajustes-picking-list");
 assert.equal(settingsPageFromSearch("?seccion=invalid"),"ajustes");
 assert.equal(PROFIT_VIEWS["rentabilidad-detalle-ventas"],"ventas");
 assert.equal(WORK_VIEWS["rentabilidad-retorno"],"rentabilidad-retorno");
});

test("Auditoría es un módulo independiente y respeta el permiso de ruta",()=>{
 const audit=groupForPage("auditoria");
 assert.equal(audit.id,"auditoria");
 assert.deepEqual(audit.tabs,[["auditoria","Auditoría"]]);
 assert.equal(groupForPage("accesos").tabs.some(([id])=>id==="auditoria"),false);
 assert.deepEqual(availableGroups(id=>id==="auditoria").map(g=>g.id),["auditoria"]);
 assert.equal(availableGroups(id=>id!=="auditoria").some(g=>g.id==="auditoria"),false);
 assert.equal(navigationUrl("auditoria"),"/auditoria");
});

import {clientMenuSettings} from "./clientMenuSettings.js";
test("configuración de clientes reproduce el menú real sin perder claves de plan",()=>{
 const groups=clientMenuSettings({modules:{compras:false,reposicion:true,informes:true,rentabilidad:false},auditEnabled:true});
 assert.deepEqual(groups.map(g=>g.id),NAVIGATION_GROUPS.map(g=>g.id));
 const purchases=groups.find(g=>g.id==="compras");
 assert.deepEqual(purchases.tabs.map(t=>[t.id,t.label]),groupForPage("compras").tabs);
 assert.equal(purchases.controls.find(c=>c.id==="reposicion").enabled,true);
 assert.equal(purchases.controls[0].enabled,false);
 assert.equal(groups.find(g=>g.id==="rentabilidad").controls.find(c=>c.id==="informes").enabled,true);
 assert.equal(groups.find(g=>g.id==="acciones").tabs.find(t=>t.id==="rentabilidad-retorno").enabled,false);
 assert.equal(groups.find(g=>g.id==="auditoria").controls[0].enabled,true);
 assert.equal(groups.find(g=>g.id==="administracion").kind,"role");
 assert.equal(clientMenuSettings({auditEnabled:true,demoSourceSlug:"ampedia"}).find(g=>g.id==="auditoria").controls[0].enabled,false);
});

test("Auditoría está inmediatamente encima de Configuración",()=>{
 const ids=NAVIGATION_GROUPS.map(g=>g.id);
 assert.equal(ids.indexOf("auditoria")+1,ids.indexOf("configuracion"));
});

test("Laboratorios y Sell out conservan el módulo de ventas",()=>{
 const groups=clientMenuSettings({modules:{ventas:true}});
 for(const id of ["ventas-laboratorios","ventas-sell-out"])
  assert.ok(groups.flatMap(g=>g.tabs).some(t=>t.id===id&&t.module==="ventas"&&t.enabled));
});
