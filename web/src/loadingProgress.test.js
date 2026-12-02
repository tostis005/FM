import test from "node:test";
import assert from "node:assert/strict";
import {taskPercent,combinedPercent,userLoadingText} from "./loadingProgress.js";
test("porcentaje de un histórico válido, sin revelar ventanas SQL",()=>{
 const scope="tenant|2026",progress={scope,done:22,total:26};
 assert.equal(taskPercent(progress,scope),84);
 assert.equal(userLoadingText(taskPercent(progress,scope)),"Cargando datos · 84 %");
 assert.doesNotMatch(userLoadingText(taskPercent(progress,scope)),/22|26|bloques|períodos/);
 assert.equal(taskPercent({scope,done:26,total:26},scope),99);
 assert.equal(taskPercent(null,scope),null);
 assert.equal(taskPercent(progress,"otro-tenant"),null);
 assert.equal(taskPercent({scope,done:3,total:0},scope),null);
 assert.equal(taskPercent({scope,done:-1,total:2},scope),0);
 assert.equal(taskPercent({scope,done:100,total:2},scope),99);
 assert.equal(taskPercent(null,scope,true),100);
});
test("porcentaje conjunto no presupone avance de compras sin conocer su tamaño",()=>{
 const sale={progress:{scope:"v",done:8,total:10},scope:"v",completed:false};
 const buy={progress:{scope:"c",done:5,total:10},scope:"c",completed:false};
 assert.equal(combinedPercent([sale,buy]),65);
 assert.equal(combinedPercent([{...sale,completed:true},buy]),75);
 assert.equal(combinedPercent([sale,{...buy,progress:null}]),null);
 assert.equal(userLoadingText(combinedPercent([sale,{...buy,progress:null}])),"Cargando datos…");
 assert.equal(combinedPercent([{...sale,completed:true},{...buy,completed:true}]),99);
});

import {availableGroups,groupForPage,startupDestination} from "./navigationSections.js";
import {readFileSync} from "node:fs";
test("una sesión sin secciones no intenta abrir Inicio indefinidamente",()=>{
 const access=()=>false;
 assert.equal(availableGroups(access).length,0);
 assert.equal(startupDestination("dashboard",groupForPage("dashboard"),null,access),null);
 assert.equal(startupDestination("dashboard",null,"dashboard",access),null);
});
test("el arranque conserva enlaces permitidos y elige una sección realmente autorizada",()=>{
 const access=id=>["ventas-laboratorios","proveedores"].includes(id);
 const first=availableGroups(access)[0].visibleTabs[0][0];
 assert.equal(startupDestination("dashboard",groupForPage("dashboard"),first,access),"ventas-laboratorios");
 assert.equal(startupDestination("proveedores",groupForPage("proveedores"),first,access),"proveedores");
 assert.equal(startupDestination("ventas",groupForPage("ventas"),first,access),"ventas-laboratorios");
});
test("el arranque muestra un estado de permisos distinto de la carga y limita peticiones",()=>{
 const app=readFileSync(new URL("./main.jsx",import.meta.url),"utf8");
 const screen=readFileSync(new URL("./LoadingState.jsx",import.meta.url),"utf8");
 assert.match(app,/pendingPermissions=\{noSections\}/);
 assert.match(app,/if\(target&&target!==page\)nav\(target\)/);
 assert.match(app,/setTimeout\(\(\)=>controller.abort\(\),timeout\)/);
 assert.match(app,/if\(selected&&e.status===403\)return loadContext\(""\)/);
 assert.match(screen,/Acceso pendiente de permisos/);
 assert.match(screen,/Cerrar sesión/);
});
