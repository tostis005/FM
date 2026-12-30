/* Smoke test estático del panel, sin dependencias ni servidor real.
 * Ejecutar con: node tests/ui-smoke.cjs
 */
const assert = require('node:assert/strict');

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/wwwroot/app.js'),'utf8');
const templateCode = fs.readFileSync(path.join(__dirname, '../src/FarmetricaSync/Core/SqlTemplates.cs'), 'utf8');
const backendCode = fs.readFileSync(path.join(__dirname, '../src/FarmetricaSync/Program.cs'), 'utf8');
assert.match(templateCode,/v\.DescuentoLinea/);
assert.match(templateCode,/v\.DescuentoOpera/);
assert.match(templateCode,/@desde/);
assert.match(templateCode,/@hasta/);
assert.match(backendCode,/\/jobs\/preview/);
assert.match(backendCode,/\/jobs\/run-all/);
assert.match(backendCode,/BulkRunPlanner\.Plan/);
assert.match(src,/Ejecutar todas/);
assert.match(src,/\/jobs\/run-all/);
assert.match(src,/window\.location\.assign\(pageRoutes\[page\]\)/);
assert.match(backendCode,/ctx\.Response\.Redirect\("\/resumen"/);
assert.match(backendCode,/MapFallbackToFile\("index\.html"\)/);
assert.doesNotMatch(src,/href="\$\{pageRoutes\[id\]\}" onclick=/);

assert.match(backendCode,/\/pharmacies\/test-draft/);
assert.match(backendCode,/\/destination\/test-draft/);
assert.match(src,/Probar conexión \(sin guardar\)/);
assert.match(src,/Ver primeros 100/);
assert.match(src,/Usar plantilla estándar/);
assert.match(src,/<details class="fm-advanced">/);
assert.match(src,/Herramientas de mantenimiento/);
assert.doesNotMatch(src,/panel\('Cómo empezar'/);
assert.doesNotMatch(src,/panel\('Formato mínimo del SELECT'/);



const connectorSource=fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Connectors/FarmaticConnector.cs'),'utf8');
assert.doesNotMatch(connectorSource,/AdaptSourceSqlAsync/);
assert.match(connectorSource,/ResolveSql\(pharmacy, job\.Sql\)/);
assert.doesNotMatch(templateCode,/r\.Descuento2\s*\)/);
assert.match(templateCode,/r\.XVend_IdVendedor/);
assert.match(templateCode,/r\.Actualizado/);
assert.match(templateCode,/r\.Demorada/);
assert.match(src,/Actualizar desde esquema y guardar/);
assert.match(src,/Actualizar tabla compras en PostgreSQL/);
assert.match(src,/Relanzar compras fallidas/);
assert.match(src,/updateAllPurchaseSchemas/);
assert.match(backendCode,/\/jobs\/compras\/update-schema-all/);
assert.match(backendCode,/\/jobs\/compras\/retry-failed/);
assert.match(backendCode,/\/entities\/compras\/migrate-postgresql/);
assert.match(src,/\/traslado/);
assert.match(src,/\/api\/configuration\/export/);
assert.match(src,/\/api\/configuration\/import/);
assert.match(backendCode,/\/configuration\/export/);
assert.match(backendCode,/\/configuration\/import/);
const tunnelSource=fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Data/SshForward.cs'),'utf8');
const postgresSource=fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Data/PostgresDestination.cs'),'utf8');
assert.match(postgresSource,/DROP COLUMN IF EXISTS/);
assert.match(postgresSource,/ApplyPurchasesSchemaAsync/);
assert.match(postgresSource,/RetireStockAsync/);
assert.match(postgresSource,/sinonimos_maestro/);
assert.ok(postgresSource.includes('DROP TABLE {stock} RESTRICT'));
assert.match(src,/Retirar tabla stock antigua de PostgreSQL/);
assert.match(src,/Actualizar desde esquema \(\$\{articleJobs.length\} artículos\)/);
assert.match(backendCode,/\/jobs\/articulos\/update-schema-all/);
assert.match(backendCode,/\/entities\/stock\/retire-postgresql/);
assert.match(templateCode,/a\.StockActual\) AS stock_actual/);
assert.doesNotMatch(templateCode,/new\("farmatic", "stock"/);
assert.match(templateCode,/new\("farmatic", "familias"/);
assert.match(templateCode,/\{\{TABLE:dbo\.Familia\}\}/);
assert.match(templateCode,/\{\{TABLE:dbo\.FamiliaAux\}\}/);
assert.match(templateCode,/\{\{TABLE:dbo\.SuperFamilia\}\}/);
assert.match(templateCode,/fa\.IdFamilia = f\.IdFamilia/);
assert.match(templateCode,/sf\.IdSuperFamilia = fa\.IdSuperFamilia/);
assert.match(src,/Preparar familias/);
assert.match(src,/createFamilyJobs/);
assert.match(src,/Preparar categorías/);
assert.match(src,/createCategoryJobs/);
assert.match(backendCode,/\/jobs\/categorias\/create-missing/);
assert.match(templateCode,/\{\{TABLE:dbo\.Categoria\}\}/);
assert.match(templateCode,/\{\{TABLE:dbo\.ArticuCat\}\}/);
assert.match(postgresSource,/CategoryJobs\.IsCategory\(entity\.Name\) && staged != totalRead/);
assert.match(src,/createVendorJobs/);
assert.match(src,/Preparar vendedores/);
assert.match(src,/\/jobs\/vendedores\/create-missing/);
assert.match(backendCode,/\/jobs\/vendedores\/create-missing/);
assert.match(templateCode,/\{\{TABLE:dbo\.Vendedor\}\}/);
assert.match(templateCode,/\{\{TABLE:dbo\.Sinonimo\}\}/);
assert.match(templateCode,/new\("farmatic", "sinonimos"/);
assert.match(backendCode,/SynonymJobs\.EnsureForFarmatic/);
assert.match(src,/href="\$\{pageRoutes\[id\]\}"/);
assert.doesNotMatch(src,/href="#\$\{pageRoutes\[id\]\}"/);

assert.match(backendCode,/\/jobs\/familias\/create-missing/);
assert.match(tunnelSource,/FingerPrintSHA256/);
assert.match(tunnelSource,/ForwardedPortLocal\("127\.0\.0\.1"/);
assert.match(tunnelSource,/client\.ConnectAsync\(ct\)/);
assert.match(postgresSource,/Pooling = !localPort\.HasValue/);
assert.match(backendCode,/\/destination\/test-ssh-draft/);
assert.match(backendCode,/MapFallbackToFile\("index\.html"\)/);
assert.match(backendCode,/worker\.GetLiveRuns\(\)\.Concat\(c\.Runs\.Where\(/);
assert.match(src,/popstate/);
assert.match(src,/\/historial/);
assert.match(src,/\.setInterval\?/);
const workerCode=fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Core/SyncWorker.cs'),'utf8');
assert.match(workerCode,/GetLiveRuns/);
assert.match(workerCode,/Provisional = p\.Phase/);
assert.match(workerCode,/SyncSchedule\.IsDue\(job, state, p, now\)/);
assert.doesNotMatch(workerCode,/successful \? job\.EveryMinutes : job\.RetryMinutes/);
assert.match(workerCode,/lastReportedBatches/);
assert.match(workerCode,/InnerException/);
assert.match(workerCode,/LastProgressUtc = DateTimeOffset\.UtcNow/);
assert.match(workerCode,/Math\.Max\(lastReportedRows, rows\)/);
assert.match(src,/state\.page==='dashboard'\)attempt\(reload\)/);
assert.match(src,/filas leídas \(provisionales\)/);
const farmaticConnector = fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Connectors/FarmaticConnector.cs'),'utf8');
assert.match(farmaticConnector,/sourceRows % 250 == 0/);
const interfaceSource = fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Connectors/ISourceConnector.cs'),'utf8');
assert.match(interfaceSource,/Action<long>\? onSourceRows/);
assert.match(src,/setPeriodPreset/);
assert.match(src,/applyModeTemplate/);
assert.match(src,/suggestedReplayMinutes/);
assert.match(src,/onchange="F.applyModeTemplate\(\)"/);
const configStore=fs.readFileSync(path.join(__dirname,'../src/FarmetricaSync/Data/ConfigStore.cs'),'utf8');
assert.match(configStore,/NormalizeForMode\(pharmacy.SystemType, entity.Name, job.Mode, job.Sql\)/);
assert.match(configStore,/Volatile\.Read\(ref _config\)/);
assert.match(configStore,/Volatile\.Write\(ref _config, next\)/);
assert.doesNotMatch(configStore,/lock \(_gate\) return selector/);
assert.match(backendCode,/api\/ping/);
assert.match(backendCode,/IPAddress\.IsLoopback\(ip\)/);
assert.match(backendCode,/solo permite el panel en localhost/);

assert.match(backendCode,/credentials\.AdminSalt, credentials\.AdminHash/);
assert.match(backendCode,/c\.Runs\.Where\(/);
assert.match(src,/reloadPending/);
assert.match(src,/AbortSignal\.timeout/);
assert.match(src,/state\.loginPending/);
assert.match(postgresSource,/SET LOCAL lock_timeout = '5s'/);
assert.match(postgresSource,/ON COMMIT PRESERVE ROWS/);
assert.match(postgresSource,/tx = await conn\.BeginTransactionAsync\(ct\)/);
const stageReadAt=postgresSource.indexOf('await foreach (var batch in rawBatches');
const snapshotTxAt=postgresSource.indexOf('tx = await conn.BeginTransactionAsync(ct);',stageReadAt);
assert.ok(snapshotTxAt>stageReadAt,'Snapshot transaction should open after all batches have staged.');

assert.match(backendCode,/NormalizeForMode\(p.SystemType, entity.Name, r.Mode, r.Sql\)/);

assert.match(src,/dailyAtLocal:/);
assert.match(src,/j_daily_at/);
assert.match(src,/j_daily_time/);
assert.doesNotMatch(src,/Reintentar después de un error \(minutos\)/);
assert.match(postgresSource,/onProgress\?\.Invoke/);

const data={
 destination:{host:'',port:5432,database:'',username:'',schema:'farmetrica',sslMode:'VerifyFull',passwordPresent:false},
 mail:{enabled:false,host:'',port:587,username:'',passwordPresent:false,from:'',to:''},
 pharmacies:[],jobs:[],runs:[],states:[],
 entities:['ventas_completas','recepciones_completas','articulos','proveedores','familias'].map((name,i)=>({id:String(i),name,description:'',columns:[{name:'origen_id',type:'text'}]}))
};
const dom={'#app':{innerHTML:''},'#toast':{textContent:'',className:'',style:{}}};
const fakeDoc={querySelector(s){return dom[s]||{focus(){}};},getElementById(){return {value:'',checked:false};}};
const fakeLocation={pathname:'/',hash:'',search:'',assign(route){this.pathname=route;this.hash='';fakeWindow.onPopstate?.();}};
const fakeWindow={scrollTo(){},location:fakeLocation,history:{pushState(_s,_t,route){fakeLocation.pathname=route;fakeLocation.hash='';},replaceState(_s,_t,route){fakeLocation.pathname=route;fakeLocation.hash='';}},addEventListener(name,cb){if(name==='popstate')this.onPopstate=cb;if(name==='hashchange')this.onHashChange=cb;},setInterval(cb){this.onRefresh=cb;}};
let runAllRequests=0;
const context={
 document:fakeDoc,
 window:fakeWindow,
 confirm:()=>true,
 fetch:async(url)=>{
   if(url==='/api/jobs/run-all'){
     runAllRequests++;
     return {ok:true,status:200,json:async()=>({eligible:1,queued:1,alreadyPending:0,initialFullQueued:0,message:'1 consultas añadidas a la cola de ejecución.'})};
   }
   return {ok:true,status:200,json:async()=>data};
 },
 clearTimeout(){},setTimeout(cb){ if(cb) cb();return 1;},console
};
vm.createContext(context);
vm.runInContext(src,context);
context.F=context.window.F; // window y ámbito global son el mismo objeto en el navegador.
async function run(){
await new Promise(resolve=>setImmediate(resolve));
function contains(value){assert.ok(dom['#app'].innerHTML.includes(value),`No aparece: ${value}`);}
contains('Panel de sincronización');
for(const [id,label] of [
 ['pharmacies','Farmacias'],['jobs','Consultas SQL'],['entities','Entidades de datos'],
 ['destination','Destino PostgreSQL'],['mail','Avisos por correo'],['history','Historial de ejecuciones'],['transfer','Exportar e importar configuración']
]){context.window.F.go(id);contains(label);}
context.window.F.go('pharmacies');context.window.F.edit('pharmacy','new');contains('p_code');contains('p_trust');
context.window.F.go('entities');context.window.F.edit('entity','new');contains('e_columns');
context.window.F.go('jobs');context.window.F.edit('job','new');contains('j_sql');contains('j_fullSql');contains('j_batch');contains('Carga completa');contains('j_period');contains('j_daily_at');
context.window.F.go('history');contains('Historial de ejecuciones');
assert.equal(fakeLocation.pathname,'/historial');
const exampleLive={jobId:'test-job',pharmacyCode:'ABC',entityName:'ventas_completas',startedUtc:new Date().toISOString(),status:'running',mode:'incremental',rows:12500,batches:3,phase:'Leyendo y preparando lotes',provisional:true};
data.runs=[exampleLive];
context.window.F.go('dashboard');
assert.equal(fakeLocation.pathname,'/resumen');
context.window.F.go('history');await new Promise(resolve=>setImmediate(resolve));
contains('12');contains('Ventas');assert.doesNotMatch(dom['#app'].innerHTML,/ventas_completas/);contains('Leyendo y preparando lotes');contains('filas leídas (provisionales)');
// La acción en masa hace una sola petición y respeta la lista de activas.
data.pharmacies=[{id:'p1',code:'ABA',enabled:true,name:'Demo',systemType:'farmatic'}];
data.jobs=[{id:'j1',pharmacyId:'p1',entityId:'0',mode:'snapshot',enabled:true,everyMinutes:60}];
context.window.F.go('jobs');
contains('Ejecutar todas');
assert.match(dom['#app'].innerHTML,/href="\/consultas"/);
assert.doesNotMatch(dom['#app'].innerHTML,/href="\/consultas" onclick=/);
await context.window.F.runAll();
assert.equal(runAllRequests,1);
fakeLocation.pathname='/farmacias';fakeWindow.onPopstate();contains('Orígenes configurados');
const historyContext={...context,window:{...fakeWindow,location:{pathname:'/historial',hash:''}}};
const freshDom={'#app':{innerHTML:''},'#toast':{textContent:'',className:'',style:{}}};
historyContext.document={...fakeDoc,querySelector(s){return freshDom[s]||{focus(){}};}};
vm.createContext(historyContext);
vm.runInContext(src,historyContext);
historyContext.F=historyContext.window.F;
await new Promise(resolve=>setImmediate(resolve));
assert.match(freshDom['#app'].innerHTML,/Historial de ejecuciones/);
console.log('OK: navegación por rutas, recarga de historial y progreso real en tablas.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
