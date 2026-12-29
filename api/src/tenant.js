import {normalizedLabSQL} from "./laboratoryIdentity.js";
import {buildAutomaticSupplierMatches} from "./supplierAutoMatch.js";
import {invalidateCachedLaboratoryOptions} from "./laboratoryOptionCache.js";
import {invalidateLastReceiptCache} from "./preparadorLastReceipt.js";
// Núcleo de selección de cliente, permisos y activación de módulos.
// Todo el contexto del tenant se obtiene en el servidor, nunca de un esquema
// arbitrario aportado por el navegador.
const SLUG = /^[a-z][a-z0-9_]{1,62}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = new Set(["administrador","gestor","farmacia","colaborador"]);
const isSuper = user => user?.role === "superadministrador";
const asEmail = value => String(value || "").trim().toLowerCase();

import {decoratePharmacy,pharmacyDataCodeSQL,pharmacySourceCodeMatchSQL} from "./pharmacyCodes.js";
import {hashInternalPassword} from "./internalPassword.js";
import {randomBytes} from "node:crypto";
import {normalizeDomain,emailDomain,validClientDomain} from "./accessPolicy.js";
import {sourceSupplierRows} from "./supplierReporting.js";
import {setupUnifiedSuppliers} from "./unifiedSuppliers.js";
import {setupTransferidorPolicy} from "./transferidorPolicy.js";
import {effectiveUserModules,validateModuleGrants,requestModules} from "./userModuleAccess.js";
import {USER_SECTIONS,effectiveUserSections,validateSectionGrants,requestSections} from "./userSectionAccess.js";
import {setupOutgoingTransfers} from "./outgoingTransfers.js";
import {setupProfiles} from "./perfiles.js";
import {appearanceFromDatabase,validateAppearance} from "./clientAppearance.js";
import {tenantScopedPharmacyIds} from "./tenantPharmacyScope.js";
import {demoPresentationMaps,maskDemoReport} from "./demoPresentation.js";
import {effectiveProfileModules,profileAllows,requestProfileOperation,explicitAuditGrant,auditAccessForMembership} from "./profilePolicy.js";
export function setupTenant(app,pool,{requireUser,requireSuperadmin,
  sendLocalInvitation=async()=>({sent:false}),localInvitationsReady=()=>false}) {
  async function resolve(req) {
    const slug = String(req.get("x-farmetrica-cliente") || req.query.cliente ||
      req.user?.tenants?.find(t=>t.active)?.slug || "ampedia").toLowerCase();
    if(!SLUG.test(slug)) return null;
    const {rows} = await pool.query(
      "SELECT slug,nombre,esquema_datos,activo,analisis_abcd_meses,demo_origen_slug,auditoria_habilitada, "+
      "(SELECT row_to_json(a) FROM farmetrica.cliente_apariencia a "+
      "WHERE a.cliente_slug=farmetrica.clientes.slug) AS appearance "+
      "FROM farmetrica.clientes WHERE slug=$1",[slug]);
    const cliente = rows[0];
    if(!cliente || !cliente.activo || !SLUG.test(cliente.esquema_datos)) return null;
    const membership=req.user?.tenants?.find(item=>item.slug===slug && item.active);
    if(!isSuper(req.user) && !membership)return null;
    const role=isSuper(req.user)?"superadministrador":membership.role;
    const {rows:modules}=await pool.query(
      "SELECT modulo_clave AS id,habilitado AS enabled FROM farmetrica.cliente_modulos WHERE cliente_slug=$1",
      [slug]);
    const {rows:pharmacies}=await pool.query(
      "SELECT f.id::text AS id,f.nombre AS name,f.ciudad AS city,f.activo AS active,f.codigo_origen AS \"sourceCode\",nullif(btrim(f.codigo_visible),'') AS \"displayCode\",f.host_origen AS \"sourceHost\",f.bd_origen AS \"sourceDatabase\",coalesce(to_jsonb(f)->>'tipo_establecimiento','farmacia') AS \"establishmentType\",nullif(btrim(coalesce(to_jsonb(f)->>'nombre_exportacion_promociones','')),'') AS \"promotionExportName\",nullif(btrim(coalesce(to_jsonb(f)->>'nombre_informe_laboratorios','')),'') AS \"laboratoryReportName\" FROM farmetrica.farmacias f WHERE f.cliente_slug=$1 ORDER BY f.id",
      [slug]);
    // El gestor trabaja con todas las farmacias del cliente; su perfil
    // continúa determinando los módulos, secciones y acciones disponibles.
    const all = ["superadministrador","administrador","gestor"].includes(role);
    const isDemo=Boolean(cliente.demo_origen_slug);
    const ids=tenantScopedPharmacyIds(pharmacies,{demo:isDemo,privileged:all,
      assignedIds:membership?.pharmacies||[]});
    const demoOriginNames=isDemo?(await pool.query(
      'SELECT nombre AS name,'+pharmacyDataCodeSQL("f")+' AS "databaseCode" '+
      'FROM farmetrica.farmacias f WHERE f.cliente_slug=$1',
      [cliente.demo_origen_slug])).rows:[];
    const demoPresentation=isDemo?demoPresentationMaps(pharmacies.map((p,i)=>
      decoratePharmacy(slug,p,{demo:true,ordinal:i+1})),demoOriginNames):null;
    const effectiveModules=effectiveProfileModules(
      effectiveUserModules(modules,membership?.module_grants,isSuper(req.user)),
      membership?.profile_permissions,isSuper(req.user));
    const auditEnabled=!isDemo&&cliente.auditoria_habilitada===true;
    const auditAccess=auditAccessForMembership(role,auditEnabled,membership);
    effectiveModules.auditoria=auditAccess;
    const effectiveSections=effectiveUserSections(effectiveModules,membership?.section_grants,isSuper(req.user),role);
    effectiveSections.auditoria=auditAccess;
    return {client: {slug:cliente.slug,name:cliente.nombre,schema:cliente.esquema_datos,
        analysisMonths:Number(cliente.analisis_abcd_meses),demo:Boolean(cliente.demo_origen_slug),
        auditEnabled,
        appearance:appearanceFromDatabase(cliente.appearance)},
      role, modules:effectiveModules,
      sections:effectiveSections,auditAccess,
      profileId:membership?.profile_id??null,profileName:membership?.profile_name??null,
      profilePermissions:membership?.profile_permissions??null,
      demoPresentation,
      pharmacies:pharmacies.filter(p=>ids.includes(Number(p.id))&&p.establishmentType!=="almacen")
        .map((p,i)=>decoratePharmacy(slug,p,{demo:Boolean(cliente.demo_origen_slug),ordinal:i+1})),
      establishments:pharmacies.filter(p=>ids.includes(Number(p.id)))
        .map((p,i)=>decoratePharmacy(slug,p,{demo:Boolean(cliente.demo_origen_slug),ordinal:i+1})),
      // Los almacenes activos forman parte de la configuración del cliente,
      // incluso si el usuario sólo tiene asignada una farmacia comercial.
      // No se incluyen como farmacia destinataria de pedidos.
      warehouses:pharmacies.filter(p=>p.active!==false&&p.establishmentType==="almacen")
        .map((p,i)=>decoratePharmacy(slug,p,{demo:isDemo,ordinal:i+1})),
      allowedPharmacyIds:ids.filter(id=>pharmacies.some(p=>Number(p.id)===id&&p.establishmentType!=="almacen"))};
  }
  function middleware(predicate=()=>true) {
    return [requireUser,async(req,res,next)=>{
      try{
        const ctx=await resolve(req);
        if(!ctx)return res.status(403).json({error:"No tienes acceso al cliente seleccionado"});
        req.context=ctx; // Context validated before permission checks for denied-access auditing.
        const required=requestModules(req);
        const requiredSections=requestSections(req);
        if(!isSuper(req.user)&&requiredSections.length&&
          !requiredSections.some(section=>ctx.sections[section]===true))
          return res.status(403).json({error:"No tienes acceso a esta subsección"});
        if(!isSuper(req.user)&&required.length&&!required.some(module=>ctx.modules[module]===true))
          return res.status(403).json({error:"No tienes acceso a este módulo"});
        const operation=requestProfileOperation(req);
        if(!isSuper(req.user)&&operation&&
         !operation.operations.some(action=>profileAllows(ctx.profilePermissions,operation.module,action)))
         return res.status(403).json({error:"Tu perfil no permite esta operación"});
        if(!predicate(ctx,req.user))return res.status(403).json({error:"No tienes permiso para esta funcionalidad"});
        // No modificar los códigos internos usados por los JOIN; transformar
        // únicamente las etiquetas de farmacia en la respuesta pública de la demo.
        if(ctx.client.demo && ctx.demoPresentation && !req._demoPresentationInstalled){
          const sendJson=res.json.bind(res);
          res.json=value=>sendJson(maskDemoReport(value,ctx.demoPresentation));
          req._demoPresentationInstalled=true;
        }
        next();
      }catch(e){next(e);}
    }];
  }
  const requireTenant=()=>middleware();
  const requireTenantAdmin=()=>middleware(ctx=>["administrador","superadministrador"].includes(ctx.role));
   const requireTenantManager=()=>middleware(ctx=>["gestor","administrador","superadministrador"].includes(ctx.role));
  const requireTenantModule=module=>middleware((ctx,user)=>isSuper(user)||ctx.modules[module]===true);
  setupOutgoingTransfers(app,pool,{requireTenantAdmin});
  setupUnifiedSuppliers(app,pool,{requireTenant,requireTenantAdmin,requireTenantManager});
  setupTransferidorPolicy(app,pool,{requireTenantManager});
  setupProfiles(app,pool,{requireTenantManager,requireSuperadmin});
  // Política de ABCD y márgenes persistida para todo el cliente.
  // Únicamente administrador o superadministrador pueden cambiarla.
  app.put("/api/tenant/configuracion-ventas",...requireTenantManager(),async(req,res,next)=>{
    try{
      const months=req.body?.analysisMonths;
      if(!Number.isInteger(months)||![3,6,12,24,36].includes(months))
        return res.status(400).json({error:"Selecciona 3, 6, 12, 24 o 36 meses"});
      const {rows}=await pool.query(
        "UPDATE farmetrica.clientes SET analisis_abcd_meses=$1 WHERE slug=$2 RETURNING analisis_abcd_meses",
        [months,req.context.client.slug]);
      if(!rows.length)return res.status(404).json({error:"Cliente no encontrado"});
      return res.json({analysisMonths:Number(rows[0].analisis_abcd_meses)});
    }catch(e){next(e)}
  });
  // Objetivo global de cobertura del cliente. No mezcla periodicidad ni plazo
  // de entrega con el número máximo de días de stock que se desea mantener.
  app.get("/api/tenant/stock-objetivo",...requireTenantManager(),async(req,res,next)=>{
    try{
      const {rows}=await pool.query(
        'SELECT cobertura_dias AS days FROM farmetrica.preparador_configuracion_cliente WHERE cliente_slug=$1',
        [req.context.client.slug]);
      res.json({days:Number(rows[0]?.days??30),defaultDays:30});
    }catch(e){next(e)}
  });
  app.put("/api/tenant/stock-objetivo",...requireTenantManager(),async(req,res,next)=>{
    const days=req.body?.days;
    if(!Number.isSafeInteger(days)||days<1||days>365)
      return res.status(400).json({error:"Elige entre 1 y 365 días de cobertura global"});
    try{
      const {rows}=await pool.query(`
       INSERT INTO farmetrica.preparador_configuracion_cliente
        (cliente_slug,cobertura_dias,actualizado_por)
       VALUES($1,$2,$3)
       ON CONFLICT(cliente_slug) DO UPDATE SET cobertura_dias=EXCLUDED.cobertura_dias,
        actualizado_por=EXCLUDED.actualizado_por,actualizado_en=now()
       RETURNING cobertura_dias AS days`,
       [req.context.client.slug,days,req.user.email]);
      res.json({days:Number(rows[0].days)});
    }catch(e){next(e)}
  });
  app.get("/api/tenant/context",...requireTenant(),async(req,res,next)=>{
    try{
    const {rows}=await pool.query(
      "SELECT slug,nombre AS name FROM farmetrica.clientes WHERE activo=true ORDER BY nombre");
    const clients=isSuper(req.user)?rows:rows.filter(c=>req.user.tenants.some(t=>t.slug===c.slug&&t.active));
    const ctx=req.context;
    res.json({user:{email:req.user.email,name:req.user.name,role:req.user.role},
      salesPvp:app.locals?.salesPvp===true,clients,client:ctx.client,role:ctx.role,modules:ctx.modules,sections:ctx.sections,auditAccess:ctx.auditAccess,
      profile:{id:ctx.profileId,name:ctx.profileName,permissions:ctx.profilePermissions},
      pharmacies:ctx.pharmacies,establishments:ctx.establishments,
      warehouses:ctx.warehouses});
    }catch(e){next(e)}
  });
  app.get("/api/admin/clientes",requireSuperadmin,async(_req,res,next)=>{
    try{
      const {rows}=await pool.query(
        "SELECT c.slug,c.nombre AS name,c.esquema_datos AS schema,c.activo AS active,c.demo_origen_slug AS \"demoSourceSlug\", c.auditoria_habilitada AS \"auditEnabled\", "+
        "coalesce(jsonb_object_agg(m.modulo_clave,m.habilitado) FILTER (WHERE m.modulo_clave IS NOT NULL),'{}'::jsonb) AS modules, "+
        "max(a.nombre_marca) AS \"brandName\",max(a.logo_url) AS \"logoUrl\", "+
        "max(a.color_primario) AS \"primaryColor\",max(a.color_secundario) AS \"secondaryColor\", "+
        "max(a.color_fondo) AS \"pageColor\", "+
        "max(a.estilo_menu) AS \"menuMode\", "+
        "max(d.almacenamiento) AS \"storageMode\",max(d.estado) AS \"deploymentState\" "+
        "FROM farmetrica.clientes c "+
        "LEFT JOIN farmetrica.cliente_modulos m ON m.cliente_slug=c.slug "+
        "LEFT JOIN farmetrica.cliente_apariencia a ON a.cliente_slug=c.slug "+
        "LEFT JOIN farmetrica.cliente_despliegues d ON d.cliente_slug=c.slug "+
        "GROUP BY c.slug ORDER BY c.nombre");
      res.json(rows.map(({brandName,logoUrl,primaryColor,secondaryColor,pageColor,menuMode,...client})=>({
        ...client,appearance:appearanceFromDatabase({brandName,logoUrl,primaryColor,secondaryColor,pageColor,menuMode})
      })));
    }catch(e){next(e);}
  });
  // Solo el superadministrador modifica la identidad visual de cada tenant.
  app.put("/api/admin/clientes/:slug/apariencia",requireSuperadmin,async(req,res,next)=>{
    const slug=String(req.params.slug||"").toLowerCase();
    if(!SLUG.test(slug))return res.status(400).json({error:"Cliente inválido"});
    const {error,appearance}=validateAppearance(req.body);
    if(error)return res.status(400).json({error});
    try{
      const {rows}=await pool.query(`
        INSERT INTO farmetrica.cliente_apariencia
          (cliente_slug,nombre_marca,logo_url,color_primario,color_secundario,color_fondo,estilo_menu,actualizado_por)
        SELECT slug,$2,$3,$4,$5,$6,$7,$8 FROM farmetrica.clientes WHERE slug=$1
        ON CONFLICT(cliente_slug) DO UPDATE SET
          nombre_marca=EXCLUDED.nombre_marca,logo_url=EXCLUDED.logo_url,
          color_primario=EXCLUDED.color_primario,color_secundario=EXCLUDED.color_secundario,
          color_fondo=EXCLUDED.color_fondo,estilo_menu=EXCLUDED.estilo_menu,actualizado_por=EXCLUDED.actualizado_por,
          actualizado_en=now()
        RETURNING nombre_marca,logo_url,color_primario,color_secundario,color_fondo,estilo_menu`,
        [slug,appearance.brandName,appearance.logoUrl,appearance.primaryColor,
         appearance.secondaryColor,appearance.pageColor,appearance.menuMode,req.user.email]);
      if(!rows.length)return res.status(404).json({error:"Cliente no encontrado"});
      res.json({appearance:appearanceFromDatabase(rows[0])});
    }catch(e){next(e)}
  });
  // Alta real de un cliente SaaS con su propio esquema PostgreSQL.
  app.post("/api/admin/clientes",requireSuperadmin,async(req,res,next)=>{
    const slug=String(req.body?.slug||"").trim().toLowerCase();
    const name=String(req.body?.name||"").trim();
    if(!SLUG.test(slug)||["public","farmetrica","information_schema","pg_catalog","ampedia"].includes(slug)||
      !name||name.length>150)return res.status(400).json({error:"Nombre o identificador de cliente inválido"});
    const db=await pool.connect();
    try{
      await db.query("BEGIN");
      const {rows:exists}=await db.query(
        "SELECT 1 FROM pg_namespace WHERE nspname=$1",[slug]);
      if(exists.length){await db.query("ROLLBACK");return res.status(409).json({error:"Ya existe un esquema con ese identificador"});}
      await db.query(`CREATE SCHEMA "${slug}"`);
      // Contrato de ventas normalizado, independiente del origen o país.
      await db.query(`CREATE TABLE "${slug}".ventas (
        farmacia_codigo text NOT NULL,
        origen_id text NOT NULL,
        fecha timestamp NOT NULL,
        articulo_id text,
        unidades numeric(18,4) NOT NULL DEFAULT 0,
        precio_unitario numeric(18,4),
        importe numeric(18,4) NOT NULL DEFAULT 0,
        numero_ticket text,
        descuento_linea numeric(18,4),
        descuento_operacion numeric(18,4),
        sincronizado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (farmacia_codigo,origen_id)
      )`);
      await db.query(`CREATE INDEX ON "${slug}".ventas (farmacia_codigo,fecha,articulo_id)`);
      await db.query(`CREATE INDEX ON "${slug}".ventas (sincronizado_en DESC)`);
      await db.query(`CREATE TABLE "${slug}".productos (
        id text PRIMARY KEY, cn text, descripcion text NOT NULL,
        familia text, activo boolean NOT NULL DEFAULT true
      )`);
      // Maestro y movimientos normalizados: mismos nombres que usa la API
      // para Ampedia y para cualquier farmacia/ERP de otros países.
      await db.query(`CREATE TABLE "${slug}".articulos (
        farmacia_codigo text NOT NULL, origen_id text NOT NULL,
        nombre text NOT NULL, codigo_nacional text, familia text,
        laboratorio text, pvp numeric(18,5), puc numeric(18,5),
        pmc numeric(18,5), stock_actual numeric(18,4),
        sincronizado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(farmacia_codigo,origen_id)
      )`);
      await db.query(`CREATE TABLE "${slug}".proveedores (
        farmacia_codigo text NOT NULL, origen_id text NOT NULL,
        nombre text NOT NULL, tipo text,
        sincronizado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(farmacia_codigo,origen_id)
      )`);
      await db.query(`CREATE TABLE "${slug}".compras (
        farmacia_codigo text NOT NULL, origen_id text NOT NULL,
        fecha timestamp NOT NULL, articulo_id text, proveedor_id text,
        proveedor_nombre text, unidades numeric(18,4) NOT NULL DEFAULT 0,
        coste_unitario numeric(18,5), importe numeric(18,4),
        sincronizado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(farmacia_codigo,origen_id)
      )`);
      // Los filtros usan el código normalizado (ERP) y la fecha. Los índices
      // simples de texto no sirven para upper(btrim(farmacia_codigo)).
      await db.query(`CREATE INDEX ON "${slug}".ventas
        ((upper(btrim(farmacia_codigo))), fecha DESC)`);
      await db.query(`CREATE INDEX ON "${slug}".compras
        ((upper(btrim(farmacia_codigo))), fecha DESC)`);
      await db.query(`CREATE INDEX ON "${slug}".compras
        ((upper(btrim(farmacia_codigo))), articulo_id, fecha DESC)`);
      await db.query(`CREATE INDEX ON "${slug}".articulos
        ((upper(btrim(farmacia_codigo))), origen_id, sincronizado_en DESC)`);
      await db.query(`CREATE INDEX ON "${slug}".proveedores
        ((upper(btrim(farmacia_codigo))), origen_id, sincronizado_en DESC)`);
      await db.query(`CREATE TABLE "${slug}".stock (
        farmacia_id integer NOT NULL, producto_id text NOT NULL,
        unidades numeric(18,3), coste_unitario numeric(18,5),
        fecha_referencia timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(farmacia_id,producto_id)
      )`);
      await db.query(`CREATE TABLE "${slug}".fm_promociones (
        id text PRIMARY KEY,
        documento jsonb NOT NULL,
        fuente text,creado_por text,actualizado_por text,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
      await db.query(`CREATE TABLE "${slug}".fm_promocion_revisiones (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        promocion_id text NOT NULL,documento_anterior jsonb NOT NULL,
        cambiado_por text NOT NULL,cambiado_en timestamptz NOT NULL DEFAULT now()
      )`);
      await db.query(`CREATE INDEX ON "${slug}".fm_promociones (actualizado_en DESC)`);
      await db.query(`CREATE INDEX ON "${slug}".fm_promocion_revisiones (promocion_id,cambiado_en DESC)`);
      await db.query("INSERT INTO farmetrica.clientes(slug,nombre,esquema_datos) VALUES($1,$2,$1)",
        [slug,name]);
      await db.query(`CREATE TRIGGER fm_abono_automatico AFTER INSERT OR UPDATE OF documento OR DELETE ON "${slug}".fm_promociones
        FOR EACH ROW EXECUTE FUNCTION farmetrica.abono_desde_promocion()`);
      await db.query("INSERT INTO farmetrica.cliente_modulos(cliente_slug,modulo_clave,habilitado) SELECT $1,clave,false FROM farmetrica.modulos",[slug]);
      // Preparar tablas nuevas sin alterar ventas/compras heredadas.
      await db.query("SELECT farmetrica.preparar_modelo_documental($1)",[slug]);
       await db.query("SELECT farmetrica.preparar_vistas_documentales($1)",[slug]);
      await db.query("COMMIT");
      res.status(201).json({slug,name,schema:slug,active:true});
    }catch(e){
      await db.query("ROLLBACK");
      if(e.code==="23505")return res.status(409).json({error:"Cliente ya existente"});
      next(e);
    }finally{db.release();}
  });
  app.put("/api/admin/clientes/:slug/modulos/:module",requireSuperadmin,async(req,res,next)=>{
    try{
      const {slug,module}=req.params;
      if(!SLUG.test(slug)||!SLUG.test(module)||typeof req.body?.enabled!=="boolean")
        return res.status(400).json({error:"Módulo o estado inválido"});
      if(module==="auditoria"){
        const {rows}=await pool.query(
          "WITH changed AS (UPDATE farmetrica.clientes SET auditoria_habilitada=$2 WHERE slug=$1 AND (NOT $2 OR demo_origen_slug IS NULL) RETURNING slug,auditoria_habilitada), synced AS (INSERT INTO farmetrica.cliente_modulos(cliente_slug,modulo_clave,habilitado) SELECT slug,'auditoria',auditoria_habilitada FROM changed ON CONFLICT(cliente_slug,modulo_clave) DO UPDATE SET habilitado=EXCLUDED.habilitado RETURNING habilitado) SELECT habilitado AS enabled FROM synced",
          [slug,req.body.enabled]);
        if(!rows.length)return res.status(400).json({error:"Cliente no encontrado o auditoría no disponible en demos"});
        return res.json({id:module,enabled:rows[0].enabled});
      }
      const {rows}=await pool.query(
        "INSERT INTO farmetrica.cliente_modulos(cliente_slug,modulo_clave,habilitado) VALUES ($1,$2,$3) ON CONFLICT(cliente_slug,modulo_clave) DO UPDATE SET habilitado=EXCLUDED.habilitado RETURNING modulo_clave AS id,habilitado AS enabled",
        [slug,module,req.body.enabled]);
      res.json(rows[0]);
    }catch(e){next(e);}
  });
  const supplierSelect='id::text,codigo_origen AS "sourceCode",nombre AS name,tipo AS type,activo AS active,cooperativa AS cooperative,ignorar_informes AS "ignoreReports",laboratorio_clave AS "laboratoryKey"';
  app.get("/api/tenant/proveedores",...requireTenantManager(),async(req,res,next)=>{
    try{
      const slug=req.context.client.slug,schema=req.context.client.schema;
      if(!SLUG.test(schema))return res.status(400).json({error:"Esquema inválido"});
      const {rows:master}=await pool.query(
        'SELECT '+supplierSelect+' FROM farmetrica.proveedores_maestro WHERE cliente_slug=$1 ORDER BY nombre,codigo_origen',[slug]);
      const ids=[...(req.context.pharmacies||[]),...(req.context.warehouses||[])]
        .map(p=>Number(p.id)).filter(Number.isSafeInteger);
      let external=[];
      if(ids.length){
        const {rows:fields}=await pool.query({
          text:"SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name IN ('proveedores','fm_recepciones_cabeceras','fm_recepciones_analitica')",
          values:[schema],query_timeout:4000
        });
        const has=(table,...cols)=>cols.every(col=>fields.some(f=>f.table_name===table&&f.column_name===col));
        const pharmacyJoin=table=>`JOIN farmetrica.farmacias f ON f.cliente_slug=$1
           AND f.id=ANY($2::int[]) AND ${pharmacySourceCodeMatchSQL("f",table+".farmacia_codigo")}`;
        if(has("proveedores","farmacia_codigo","origen_id","nombre")){
          const {rows}=await pool.query({text:`SELECT f.id::text AS "pharmacyId",
            upper(btrim(p.origen_id::text)) AS "sourceCode",
            upper(btrim(p.farmacia_codigo::text)) AS "pharmacyCode",
            min(nullif(btrim(p.nombre::text),'')) AS name,
            'farmatic' AS source
            FROM "${schema}".proveedores p ${pharmacyJoin("p")}
            WHERE nullif(btrim(p.origen_id::text),'') IS NOT NULL
            GROUP BY f.id,upper(btrim(p.origen_id::text)),upper(btrim(p.farmacia_codigo::text))`,
           values:[slug,ids],query_timeout:10000});
          external.push(...rows);
        }else if(ids.length===1&&has("proveedores","id","nombre")){
          // Un catálogo sin farmacia_codigo nunca puede asignarse a
          // varias farmacias: el código local no es globalmente único.
          const {rows}=await pool.query({text:`SELECT $1::text AS "pharmacyId",
            upper(btrim(id::text)) AS "sourceCode",
            min(nullif(btrim(nombre::text),'')) AS name,'farmatic' AS source
            FROM "${schema}".proveedores WHERE nullif(btrim(id::text),'') IS NOT NULL
            GROUP BY upper(btrim(id::text))`,
            values:[String(ids[0])],query_timeout:10000});
          external.push(...rows);
        }

        // Combinar SIEMPRE el ERP con los proveedores de albaranes completos.
        // Antes solo se consultaban las recepciones si TODO el catálogo ERP
        // estaba vacío: un único proveedor sincronizado ocultaba al resto.
        let received=[];
        if(has("fm_recepciones_cabeceras","farmacia_codigo","proveedor_origen_id")){
          const name=has("fm_recepciones_cabeceras","proveedor_nombre")?
            "min(nullif(btrim(h.proveedor_nombre::text),''))":"NULL::text";
          const {rows}=await pool.query({text:`SELECT f.id::text AS "pharmacyId",
            upper(btrim(h.proveedor_origen_id::text)) AS "sourceCode",
            upper(btrim(h.farmacia_codigo::text)) AS "pharmacyCode",
            ${name} AS name,'recepciones' AS source
            FROM "${schema}".fm_recepciones_cabeceras h JOIN farmetrica.farmacias f
             ON f.cliente_slug=$1 AND f.id=ANY($2::int[])
             AND ${pharmacySourceCodeMatchSQL("f","h.farmacia_codigo",true)}
            WHERE nullif(btrim(h.proveedor_origen_id::text),'') IS NOT NULL
              AND h.lineas_completas IS TRUE AND h.eliminada_logicamente IS NOT TRUE
            GROUP BY f.id,upper(btrim(h.proveedor_origen_id::text)),upper(btrim(h.farmacia_codigo::text))`,
           values:[slug,ids],query_timeout:14000});
          received=rows;
        }

        if(has("fm_recepciones_analitica","proveedor_id")&&
            (has("fm_recepciones_analitica","farmacia_codigo")||
             has("fm_recepciones_analitica","farmacia_id"))){
          // La vista documental Farmatic puede exponer proveedor_nombre
          // como NULL para todas las recepciones. No escanearla si ya
          // contamos con cabeceras: no aportaría nombres y arriesga timeout.
          const needAll=!has("fm_recepciones_cabeceras","farmacia_codigo","proveedor_origen_id");
          if(needAll){
            const analyticsJoin=has("fm_recepciones_analitica","farmacia_codigo")?
              pharmacyJoin("r"):
              "JOIN farmetrica.farmacias f ON f.cliente_slug=$1 AND f.id=ANY($2::int[]) AND f.id=r.farmacia_id";
            const name=has("fm_recepciones_analitica","proveedor_nombre")?
              "min(nullif(btrim(r.proveedor_nombre::text),''))":"NULL::text";
            const values=[slug,ids];
            const {rows}=await pool.query({text:`SELECT f.id::text AS "pharmacyId",
              upper(btrim(r.proveedor_id::text)) AS "sourceCode",
              ${has("fm_recepciones_analitica","farmacia_codigo")?
               "upper(btrim(r.farmacia_codigo::text))":pharmacyDataCodeSQL("f")} AS "pharmacyCode",
              ${name} AS name,'recepciones' AS source
              FROM "${schema}".fm_recepciones_analitica r ${analyticsJoin}
              WHERE nullif(btrim(r.proveedor_id::text),'') IS NOT NULL
              GROUP BY f.id,upper(btrim(r.proveedor_id::text)),${has("fm_recepciones_analitica","farmacia_codigo")?
               "upper(btrim(r.farmacia_codigo::text))":pharmacyDataCodeSQL("f")}`,
              values,query_timeout:16000});
            received.push(...rows);
          }
        }
        external.push(...received);
      }
      res.json(sourceSupplierRows(master,external));
    }catch(e){next(e)}
  });
  // Solo vincula automáticamente coincidencias de nombres inequívocas.
  // No inferir proveedores desde sus códigos ni reescribir asignaciones manuales.
  app.post("/api/tenant/proveedores/autovincular",...requireTenantAdmin(),async(req,res,next)=>{
   const incoming=req.body?.suppliers,apply=req.body?.apply===true;
   if(!Array.isArray(incoming)||incoming.length>2000)
    return res.status(400).json({error:"Selección de proveedores inválida"});
   try{
    const {rows:sourceLabs}=await pool.query(`
     SELECT laboratorio_nombre AS name FROM farmetrica.articulos_laboratorio_maestro
     WHERE fuente='vademecum'
     UNION ALL SELECT laboratorio_titular FROM farmetrica.nomenclator_presentaciones
     UNION ALL SELECT laboratorio_comercializador FROM farmetrica.nomenclator_presentaciones`);
    const suggestions=buildAutomaticSupplierMatches(incoming,sourceLabs.map(row=>row.name));
    if(!apply)return res.json({suggestions,count:suggestions.length,applied:0});
    if(!suggestions.length)return res.json({suggestions:[],count:0,applied:0});
    const {rows}=await pool.query(`
     INSERT INTO farmetrica.proveedores_maestro
      (cliente_slug,codigo_origen,nombre,laboratorio_clave)
     SELECT $1,items.source_code,items.name,items.lab_key
     FROM jsonb_to_recordset($2::jsonb)
       AS items(source_code text,name text,lab_key text)
     ON CONFLICT(cliente_slug,codigo_origen)
     DO UPDATE SET laboratorio_clave=EXCLUDED.laboratorio_clave,actualizado_en=now()
     WHERE farmetrica.proveedores_maestro.laboratorio_clave IS NULL
       AND farmetrica.proveedores_maestro.cooperativa IS NOT TRUE
     RETURNING codigo_origen AS "sourceCode",laboratorio_clave AS "laboratoryKey"`,
     [req.context.client.slug,JSON.stringify(suggestions.map(item=>({
      source_code:item.sourceCode,name:item.name,lab_key:item.laboratoryKey
     })))]);
    invalidateCachedLaboratoryOptions(pool,req.context.client.slug);
   invalidateLastReceiptCache(pool,req.context.client.slug);
    res.json({suggestions,count:suggestions.length,applied:rows.length,updated:rows});
   }catch(e){next(e)}
  });
  // Un solo clic guarda el indicador. Un proveedor importado sin ficha manual
  // crea únicamente su ficha de configuración, sin tocar los datos del ERP.
  // Asignación global: un código de proveedor del ERP corresponde a un
  // laboratorio del vademécum/AEMPS. Las excepciones por farmacia se conservan.
  app.put("/api/tenant/proveedores/laboratorio",...requireTenantAdmin(),async(req,res,next)=>{
    const sourceCode=String(req.body?.sourceCode||"").trim().toUpperCase();
    const name=String(req.body?.name||"").trim();
    const key=req.body?.laboratoryKey===null||req.body?.laboratoryKey===""?
      null:String(req.body?.laboratoryKey||"").trim().toUpperCase();
    if(!/^[A-Z0-9_.-]{1,60}$/.test(sourceCode)||!name||name.length>200||
      (key!==null&&!/^N:[A-Z0-9 ]{1,210}$/.test(key)))
      return res.status(400).json({error:"Proveedor o laboratorio no válido"});
    try{
      if(key){
        const {rows}=await pool.query(`
          SELECT EXISTS(
           SELECT 1 FROM farmetrica.articulos_laboratorio_maestro a
           WHERE 'N:'||${normalizedLabSQL("a.laboratorio_nombre")}=$1
             OR a.laboratorio_clave=$1
           UNION ALL
           SELECT 1 FROM farmetrica.nomenclator_presentaciones n
           WHERE 'N:'||${normalizedLabSQL("n.laboratorio_titular")}=$1
             OR 'N:'||${normalizedLabSQL("n.laboratorio_comercializador")}=$1
           UNION ALL SELECT 1 FROM farmetrica.laboratorios_personalizados own
             WHERE own.cliente_slug=$2 AND own.laboratorio_clave=$1
          ) AS found`,[key,req.context.client.slug]);
        if(!rows[0]?.found)return res.status(400).json({error:"Este laboratorio no existe en las fuentes importadas"});
      }
      const {rows}=await pool.query(`
       INSERT INTO farmetrica.proveedores_maestro
         (cliente_slug,codigo_origen,nombre,laboratorio_clave)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(cliente_slug,codigo_origen) DO UPDATE SET
        laboratorio_clave=EXCLUDED.laboratorio_clave,actualizado_en=now()
       WHERE NOT farmetrica.proveedores_maestro.cooperativa
       RETURNING ${supplierSelect}`,
       [req.context.client.slug,sourceCode,name,key]);
      if(!rows.length)
       return res.status(409).json({error:"Las cooperativas no pueden asignarse a un único laboratorio"});
      invalidateCachedLaboratoryOptions(pool,req.context.client.slug);
   invalidateLastReceiptCache(pool,req.context.client.slug);
      res.json(rows[0]);
    }catch(e){next(e)}
  });
  app.patch("/api/tenant/proveedores/indicadores",...requireTenantAdmin(),async(req,res,next)=>{
    try{
      const sourceCode=String(req.body?.sourceCode||"").trim().toUpperCase();
      const name=String(req.body?.name||"").trim();
      const field=req.body?.field;
      const value=req.body?.value;
      if(!/^[A-Z0-9_.-]{1,60}$/.test(sourceCode)||!name||name.length>200||
       !["cooperative","ignoreReports"].includes(field)||typeof value!=="boolean")
        return res.status(400).json({error:"Indicador de proveedor inválido"});
      const flag=field==="cooperative"?"cooperativa":"ignorar_informes";
      const query=`INSERT INTO farmetrica.proveedores_maestro
        (cliente_slug,codigo_origen,nombre,${flag})
        VALUES($1,$2,$3,$4)
        ON CONFLICT(cliente_slug,codigo_origen) DO UPDATE
        SET ${flag}=EXCLUDED.${flag},actualizado_en=now()
        RETURNING ${supplierSelect}`;
      const {rows}=await pool.query(query,[req.context.client.slug,sourceCode,name,value]);
      // Invalidar márgenes precalculados: la exclusión afecta al coste
      // histórico que alimenta ABCD y rentabilidad. La recarga lo reconstruye.
      await pool.query("UPDATE farmetrica.ventas_analitica_estado SET calculado_en=to_timestamp(0) WHERE cliente_slug=$1",
        [req.context.client.slug]);
      invalidateCachedLaboratoryOptions(pool,req.context.client.slug);
   invalidateLastReceiptCache(pool,req.context.client.slug);
      res.json(rows[0]);
    }catch(e){next(e)}
  });
  app.post("/api/tenant/proveedores",...requireTenantAdmin(),async(req,res,next)=>{
    try{
      const code=String(req.body?.sourceCode||"").trim().toUpperCase(),
        name=String(req.body?.name||"").trim(),
        type=String(req.body?.type||"sin_clasificar"),active=req.body?.active;
      if(!/^[A-Z0-9_.-]{1,60}$/.test(code)||!name||name.length>200||
         !["cooperativa","laboratorio","mayorista","otros","sin_clasificar"].includes(type)||
         typeof active!=="boolean")return res.status(400).json({error:"Revisa los datos del proveedor"});
      const coop=req.body?.cooperative===undefined?type==="cooperativa":req.body.cooperative;
      const ignored=req.body?.ignoreReports??false;
      if(typeof coop!=="boolean"||typeof ignored!=="boolean")
        return res.status(400).json({error:"Indicadores inválidos"});
      const {rows}=await pool.query(
        'INSERT INTO farmetrica.proveedores_maestro(cliente_slug,codigo_origen,nombre,tipo,activo,cooperativa,ignorar_informes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING '+supplierSelect,
        [req.context.client.slug,code,name,type,active,coop,ignored]);
      invalidateCachedLaboratoryOptions(pool,req.context.client.slug);
   invalidateLastReceiptCache(pool,req.context.client.slug);
      res.status(201).json(rows[0]);
    }catch(e){next(e)}
  });
  app.patch("/api/tenant/proveedores/:id",...requireTenantAdmin(),async(req,res,next)=>{
    try{
      if(!/^[1-9][0-9]{0,17}$/.test(req.params.id))return res.status(400).json({error:"Proveedor inválido"});
      const code=String(req.body?.sourceCode||"").trim().toUpperCase(),
        name=String(req.body?.name||"").trim(),
        type=String(req.body?.type||"sin_clasificar"),active=req.body?.active;
      if(!/^[A-Z0-9_.-]{1,60}$/.test(code)||!name||name.length>200||
         !["cooperativa","laboratorio","mayorista","otros","sin_clasificar"].includes(type)||
         typeof active!=="boolean")return res.status(400).json({error:"Revisa los datos del proveedor"});
      const coop=req.body?.cooperative===undefined?type==="cooperativa":req.body.cooperative;
      const ignored=req.body?.ignoreReports??false;
      if(typeof coop!=="boolean"||typeof ignored!=="boolean")
        return res.status(400).json({error:"Indicadores inválidos"});
      const {rows}=await pool.query(
        'UPDATE farmetrica.proveedores_maestro SET codigo_origen=$3,nombre=$4,tipo=$5,activo=$6,cooperativa=$7,ignorar_informes=$8,actualizado_en=now() WHERE id=$1 AND cliente_slug=$2 RETURNING '+supplierSelect,
        [req.params.id,req.context.client.slug,code,name,type,active,coop,ignored]);
      if(!rows.length)return res.status(404).json({error:"Proveedor no encontrado"});
      await pool.query("UPDATE farmetrica.ventas_analitica_estado SET calculado_en=to_timestamp(0) WHERE cliente_slug=$1",[req.context.client.slug]);
      invalidateCachedLaboratoryOptions(pool,req.context.client.slug);
   invalidateLastReceiptCache(pool,req.context.client.slug);
      res.json(rows[0]);
    }catch(e){next(e)}
  });
  // Maestro completo para administración; no se mezcla el almacén con los
  // filtros comerciales ni se ofrece como farmacia para asignación de usuarios.
  app.get("/api/tenant/establecimientos",...requireTenantManager(),
    (req,res)=>res.json(req.context.establishments));
  // La administración necesita ver también las farmacias deshabilitadas de la demo
  // para volver a habilitarlas; el ámbito operativo NO las incluye.
  app.get("/api/admin/clientes/:slug/farmacias",requireSuperadmin,async(req,res,next)=>{
    const slug=String(req.params.slug||"").toLowerCase();
    if(!SLUG.test(slug))return res.status(400).json({error:"Cliente inválido"});
    try{
      const {rows:[client]}=await pool.query(
        "SELECT demo_origen_slug FROM farmetrica.clientes WHERE slug=$1",[slug]);
      if(!client)return res.status(404).json({error:"Cliente inexistente"});
      if(!client.demo_origen_slug)return res.status(400).json({error:"Este cliente no es una demo"});
      const {rows}=await pool.query(
        "SELECT id::text AS id,nombre AS name,ciudad AS city,activo AS active, "+
        "codigo_visible AS \"displayCode\", "+
        "coalesce(to_jsonb(f)->>'tipo_establecimiento','farmacia') AS \"establishmentType\" "+
        "FROM farmetrica.farmacias f WHERE cliente_slug=$1 ORDER BY id",[slug]);
      res.json(rows.map((p,i)=>({
        id:p.id,name:p.name,city:p.city,active:p.active,
        establishmentType:p.establishmentType,
        displayCode:/^[A-Z0-9_-]{2,8}$/.test(String(p.displayCode||""))?
          p.displayCode:"D"+String(i+1).padStart(2,"0")
      })));
    }catch(e){next(e)}
  });
  app.get("/api/tenant/farmacias",...requireTenant(),(req,res)=>res.json(req.context.pharmacies));
  app.post("/api/tenant/farmacias",...requireTenantAdmin(),async(req,res,next)=>{
    try{
      if(req.context.client.demo)return res.status(403).json({error:"Las farmacias demo se crean desde el cliente de origen"});
      const f=validatePharmacy(req.body);
      const type=req.body?.establishmentType||"farmacia";
      const promotionExportName=String(req.body?.promotionExportName||"").trim();
      const laboratoryReportName=String(req.body?.laboratoryReportName||"").trim();
      if(promotionExportName.length>150||laboratoryReportName.length>150)
        return res.status(400).json({error:"El nombre para exportar no puede superar 150 caracteres"});
      if(!["farmacia","almacen"].includes(type))
        return res.status(400).json({error:"Tipo de establecimiento inválido"});
      if(!visibleCodeValid(f.sourceCode))
        return res.status(400).json({error:"El código inicial debe tener entre 2 y 8 caracteres"});
      if(!await visibleCodeAvailable(req,res,f.sourceCode,0))return;
      const {rows}=await pool.query(
        'INSERT INTO farmetrica.farmacias(cliente_slug,nombre,ciudad,activo,codigo_origen,host_origen,bd_origen,codigo_visible,tipo_establecimiento,nombre_exportacion_promociones,nombre_informe_laboratorios) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id::text AS id,nombre AS name,ciudad AS city,activo AS active,codigo_origen AS "sourceCode",codigo_visible AS "displayCode",host_origen AS "sourceHost",bd_origen AS "sourceDatabase",tipo_establecimiento AS "establishmentType",nombre_exportacion_promociones AS "promotionExportName",nombre_informe_laboratorios AS "laboratoryReportName"',
        [req.context.client.slug,f.name,f.city,f.active,f.sourceCode,f.sourceHost,f.sourceDatabase,f.sourceCode,type,type==="almacen"?promotionExportName||null:null,laboratoryReportName||null]);
      res.status(201).json(decoratePharmacy(req.context.client.slug,rows[0]));
    }catch(e){next(e);}
  });
  // Codigo visible (solo presentación): no cambiar el ID ni codigo_origen del ERP.
  async function visibleCodeAvailable(req,res,code,id){
    const {rows}=await pool.query(
      "SELECT id FROM farmetrica.farmacias WHERE cliente_slug=$1 AND id<>$2 "+
      "AND upper(btrim(coalesce(nullif(codigo_visible,''),"+
      "CASE WHEN upper(btrim(codigo_origen))='ALMACEN' THEN 'ALM' "+
      "WHEN cliente_slug='ampedia' AND id=5 "+
      "AND upper(btrim(codigo_origen)) IN ('POL','VAL') THEN 'POL' "+
      "ELSE codigo_origen END)))=$3 LIMIT 1",
      [req.context.client.slug,Number(id)||0,code]);
    if(rows.length){
      res.status(409).json({error:"Otro establecimiento ya utiliza ese código visible"});
      return false;
    }
    return true;
  }
  const visibleCodeValid=code=>/^[A-Z0-9_-]{2,8}$/.test(code);
  // Configuración independiente por cliente: cualquier establecimiento puede
  // ser farmacia o almacén, con 0, 1 o varios almacenes activos. El código ERP
  // y los movimientos de origen nunca se modifican. Transacción serializada
  // para impedir desactivar la última farmacia comercial.
  app.patch("/api/tenant/establecimientos/:id/configuracion",
    ...requireTenantAdmin(),async(req,res,next)=>{
    const id=Number(req.params.id);
    const name=String(req.body?.name||"").trim(),
      city=String(req.body?.city||"").trim(),
      displayCode=String(req.body?.displayCode||"").trim().toUpperCase(),
      promotionExportName=String(req.body?.promotionExportName||"").trim(),
      laboratoryReportName=req.body?.laboratoryReportName===undefined?undefined:String(req.body.laboratoryReportName||"").trim(),
      active=req.body?.active,
      type=req.body?.establishmentType;
    if(!Number.isSafeInteger(id)||id<1||id>999999999||
       !name||name.length>150||city.length>150||!visibleCodeValid(displayCode)||
       typeof active!=="boolean"||!["farmacia","almacen"].includes(type)||
      promotionExportName.length>150||(laboratoryReportName?.length||0)>150)
      return res.status(400).json({error:"Datos de establecimiento inválidos"});
    const db=await pool.connect();
    try{
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[req.context.client.slug]);
      const {rows:existing}=await db.query(
        "SELECT id FROM farmetrica.farmacias WHERE id=$1 AND cliente_slug=$2 FOR UPDATE",
        [id,req.context.client.slug]);
      if(!existing.length){
        await db.query("ROLLBACK");
        return res.status(404).json({error:"Establecimiento no encontrado"});
      }
      const {rows:duplicates}=await db.query(
        "SELECT 1 FROM farmetrica.farmacias WHERE cliente_slug=$1 AND id<>$2 "+
        "AND upper(btrim(coalesce(nullif(codigo_visible,''),codigo_origen)))=$3 LIMIT 1",
        [req.context.client.slug,id,displayCode]);
      if(duplicates.length){
        await db.query("ROLLBACK");
        return res.status(409).json({error:"Otro establecimiento ya usa ese código visible"});
      }
      if(type==="almacen"||!active){
        const {rows:remaining}=await db.query(
          "SELECT count(*)::int AS n FROM farmetrica.farmacias "+
          "WHERE cliente_slug=$1 AND id<>$2 AND activo=true "+
          "AND coalesce(tipo_establecimiento,'farmacia')='farmacia'",
          [req.context.client.slug,id]);
        if(remaining[0]?.n===0){
          await db.query("ROLLBACK");
          return res.status(409).json({error:"Debe permanecer al menos una farmacia activa"});
        }
      }
      const {rows}=await db.query(
        'UPDATE farmetrica.farmacias SET nombre=$3,ciudad=$4,activo=$5,'+
        'codigo_visible=$6,tipo_establecimiento=$7,nombre_exportacion_promociones=$8,nombre_informe_laboratorios=CASE WHEN $9::boolean THEN $10::text ELSE nombre_informe_laboratorios END,actualizado_en=now() '+
        'WHERE id=$1 AND cliente_slug=$2 RETURNING id::text AS id,nombre AS name,'+
        'ciudad AS city,activo AS active,codigo_origen AS "sourceCode",'+
        'codigo_visible AS "displayCode",tipo_establecimiento AS "establishmentType",'+
        'nombre_exportacion_promociones AS "promotionExportName",nombre_informe_laboratorios AS "laboratoryReportName"',
        [id,req.context.client.slug,name,city,active,displayCode,type,
         type==="almacen"?promotionExportName||null:null,laboratoryReportName!==undefined,laboratoryReportName??null]);
      await db.query("COMMIT");
      res.json(decoratePharmacy(req.context.client.slug,rows[0],
        {demo:req.context.client.demo}));
    }catch(e){await db.query("ROLLBACK").catch(()=>{});next(e)}
    finally{db.release()}
  });
  app.patch("/api/tenant/establecimientos/:id",...requireTenantAdmin(),async(req,res,next)=>{
    try{
      if(!/^[1-9]\d{0,8}$/.test(req.params.id))
        return res.status(400).json({error:"Establecimiento inválido"});
      const name=String(req.body?.name||"").trim();
      const displayCode=String(req.body?.displayCode||"").trim().toUpperCase();
      if(!name||name.length>150)
        return res.status(400).json({error:"El nombre debe tener entre 1 y 150 caracteres"});
      if(!visibleCodeValid(displayCode))
        return res.status(400).json({error:"El código visible debe tener entre 2 y 8 caracteres (letras, números, _ o -)"});
      if(!await visibleCodeAvailable(req,res,displayCode,req.params.id))return;
      const {rows}=await pool.query(
        'UPDATE farmetrica.farmacias SET nombre=$3,codigo_visible=$4,actualizado_en=now() '+
        "WHERE id=$1 AND cliente_slug=$2 AND upper(btrim(codigo_origen))='ALMACEN' "+
        'RETURNING id::text AS id,nombre AS name,codigo_origen AS "sourceCode",codigo_visible AS "displayCode"',
        [Number(req.params.id),req.context.client.slug,name,displayCode]);
      if(!rows.length)return res.status(404).json({error:"Almacén no encontrado en este cliente"});
      res.json({id:rows[0].id,name:rows[0].name,sourceCode:rows[0].sourceCode,
        displayCode:rows[0].displayCode,establishmentType:"almacen"});
    }catch(e){next(e);}
  });
  app.patch("/api/tenant/farmacias/:id",...requireTenantAdmin(),async(req,res,next)=>{
    try{
      if(!/^[1-9]\d{0,8}$/.test(req.params.id))return res.status(400).json({error:"Farmacia inválida"});
      if(req.context.client.demo){
        const name=String(req.body?.name||"").trim(),city=String(req.body?.city||"").trim();
        const displayCode=String(req.body?.displayCode||"").trim().toUpperCase();
        if(!name||name.length>150||city.length>150||typeof req.body?.active!=="boolean"||
           !visibleCodeValid(displayCode))
          return res.status(400).json({error:"Datos de farmacia demo inválidos"});
        if(!await visibleCodeAvailable(req,res,displayCode,req.params.id))return;
        if(!req.body.active){
          // El panel permite desactivar todas salvo la última farmacia.
          // La comprobación y la actualización se serializan por demo.
          const db=await pool.connect();
          try{
            await db.query("BEGIN");
            await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[req.context.client.slug]);
            const {rows:remaining}=await db.query(
              "SELECT count(*)::int AS n FROM farmetrica.farmacias "+
              "WHERE cliente_slug=$1 AND id<>$2 AND activo=true "+
              "AND upper(btrim(codigo_origen))<>'ALMACEN'",
              [req.context.client.slug,Number(req.params.id)]);
            if(!remaining[0]?.n){
              await db.query("ROLLBACK");
              return res.status(409).json({error:"La demo debe mantener al menos una farmacia activa"});
            }
            const {rows}=await db.query(
              'UPDATE farmetrica.farmacias SET nombre=$3,ciudad=$4,activo=$5,codigo_visible=$6,actualizado_en=now() WHERE id=$1 AND cliente_slug=$2 AND upper(btrim(codigo_origen))<>\'ALMACEN\' RETURNING id::text AS id,nombre AS name,ciudad AS city,activo AS active,codigo_origen AS "sourceCode",codigo_visible AS "displayCode"',
              [Number(req.params.id),req.context.client.slug,name,city,false,displayCode]);
            if(!rows.length){await db.query("ROLLBACK");return res.status(404).json({error:"Farmacia no encontrada"});}
            await db.query("COMMIT");
            return res.json(decoratePharmacy(req.context.client.slug,rows[0],{demo:true}));
          }catch(e){await db.query("ROLLBACK").catch(()=>{});throw e}
          finally{db.release()}
        }
        const {rows}=await pool.query(
          'UPDATE farmetrica.farmacias SET nombre=$3,ciudad=$4,activo=$5,actualizado_en=now() WHERE id=$1 AND cliente_slug=$2 AND upper(btrim(codigo_origen))<>\'ALMACEN\' RETURNING id::text AS id,nombre AS name,ciudad AS city,activo AS active,codigo_origen AS "sourceCode"',
          [Number(req.params.id),req.context.client.slug,name,city,true,displayCode]);
        if(!rows.length)return res.status(404).json({error:"Farmacia no encontrada"});
        return res.json(decoratePharmacy(req.context.client.slug,rows[0],
          {demo:true,ordinal:req.context.pharmacies.findIndex(p=>p.id===String(req.params.id))+1}));
      }
      const f=validatePharmacy(req.body);
      const displayCode=String(req.body?.displayCode||f.sourceCode).trim().toUpperCase();
      if(!visibleCodeValid(displayCode))
        return res.status(400).json({error:"El código visible debe tener entre 2 y 8 caracteres (letras, números, _ o -)"});
      if(!await visibleCodeAvailable(req,res,displayCode,req.params.id))return;
      // El antiguo código origen, host y base ERP nunca se reescriben al editar.
      const {rows}=await pool.query(
        'UPDATE farmetrica.farmacias SET nombre=$3,ciudad=$4,activo=$5,codigo_visible=$6,actualizado_en=now() '+
        "WHERE id=$1 AND cliente_slug=$2 AND upper(btrim(codigo_origen))<>'ALMACEN' "+
        'RETURNING id::text AS id,nombre AS name,ciudad AS city,activo AS active,codigo_origen AS "sourceCode",codigo_visible AS "displayCode",host_origen AS "sourceHost",bd_origen AS "sourceDatabase"',
        [Number(req.params.id),req.context.client.slug,f.name,f.city,f.active,displayCode]);
      if(!rows.length)return res.status(404).json({error:"Farmacia no encontrada"});
      res.json(decoratePharmacy(req.context.client.slug,rows[0]));
    }catch(e){next(e);}
  });
  // Los dominios autorizados pertenecen al cliente, nunca a una lista global.
  app.get("/api/admin/clientes/:slug/dominios",requireSuperadmin,async(req,res,next)=>{
    const slug=String(req.params.slug||"").toLowerCase();
    if(!SLUG.test(slug))return res.status(400).json({error:"Cliente no válido"});
    try{
      const {rows}=await pool.query(
       'SELECT dominio AS domain,activo AS active,farmacia_id::text AS "pharmacyId" FROM farmetrica.cliente_dominios WHERE cliente_slug=$1 ORDER BY dominio',
       [slug]);res.json(rows);
    }catch(e){next(e)}
  });
  app.put("/api/admin/clientes/:slug/dominios",requireSuperadmin,async(req,res,next)=>{
    const slug=String(req.params.slug||"").toLowerCase();
    const domain=normalizeDomain(req.body?.domain),active=req.body?.active;
    const pharmacyId=req.body?.pharmacyId?Number(req.body.pharmacyId):null;
    if(!SLUG.test(slug)||!validClientDomain(domain)||typeof active!=="boolean"||
      (pharmacyId!==null&&(!Number.isSafeInteger(pharmacyId)||pharmacyId<1)))
      return res.status(400).json({error:"Dominio corporativo o farmacia no válidos"});
    try{
      const {rows:[client]}=await pool.query(
       "SELECT slug FROM farmetrica.clientes WHERE slug=$1",[slug]);
      if(!client)return res.status(404).json({error:"Cliente no encontrado"});
      if(pharmacyId!==null){
       const {rows}=await pool.query(
        "SELECT id FROM farmetrica.farmacias WHERE cliente_slug=$1 AND id=$2",[slug,pharmacyId]);
       if(!rows.length)return res.status(400).json({error:"La farmacia no pertenece al cliente"});
      }
      const {rows}=await pool.query(`INSERT INTO farmetrica.cliente_dominios
       (cliente_slug,dominio,activo,farmacia_id) VALUES($1,$2,$3,$4)
       ON CONFLICT(cliente_slug,dominio) DO UPDATE
       SET activo=EXCLUDED.activo,farmacia_id=EXCLUDED.farmacia_id,actualizado_en=now()
       RETURNING dominio AS domain,activo AS active,farmacia_id::text AS "pharmacyId"`,
       [slug,domain,active,pharmacyId]);
      res.json(rows[0]);
    }catch(e){
      if(e.code==="23505")return res.status(409).json({error:"Este dominio ya pertenece a otro cliente"});
      next(e)
    }
  });
  app.delete("/api/admin/clientes/:slug/dominios/:domain",requireSuperadmin,async(req,res,next)=>{
    const slug=String(req.params.slug||"").toLowerCase(),domain=normalizeDomain(req.params.domain);
    if(!SLUG.test(slug)||!validClientDomain(domain))
     return res.status(400).json({error:"Dominio no válido"});
    try{
      const {rowCount}=await pool.query(
       "DELETE FROM farmetrica.cliente_dominios WHERE cliente_slug=$1 AND dominio=$2",
       [slug,domain]);res.json({deleted:rowCount>0});
    }catch(e){next(e)}
  });
  app.get("/api/tenant/dominios",...requireTenantManager(),async(req,res,next)=>{
    try{
      const {rows}=await pool.query(
       "SELECT dominio AS domain FROM farmetrica.cliente_dominios WHERE cliente_slug=$1 AND activo=true ORDER BY dominio",
       [req.context.client.slug]);res.json(rows);
    }catch(e){next(e)}
  });
  // Solo módulos habilitados para el cliente. Los cambios de plan
  // prevalecen sobre cualquier asignación individual existente.
  app.get("/api/tenant/usuarios/modulos",...requireTenantManager(),async(req,res,next)=>{
    try{
      const {rows}=await pool.query(
        `SELECT cm.modulo_clave AS id,m.nombre AS name
         FROM farmetrica.cliente_modulos cm
         JOIN farmetrica.modulos m ON m.clave=cm.modulo_clave
         WHERE cm.cliente_slug=$1 AND cm.habilitado=true ORDER BY m.nombre`,
        [req.context.client.slug]);
      const enabled=new Set(rows.map(m=>m.id));
      const sections=USER_SECTIONS.filter(s=>enabled.has(s.module));
      res.json({modules:rows,grantable:req.context.role==="superadministrador"?rows.map(m=>m.id):
        rows.filter(m=>req.context.modules[m.id]===true).map(m=>m.id),
        sections,grantableSections:sections.filter(s=>req.context.sections[s.id]===true).map(s=>s.id)});
    }catch(e){next(e);}
  });
  // Shared by the list and the mutation, including the manager's full pharmacy scope.
  const deletableMembershipSQL=`uc.email<>$4 AND NOT EXISTS
    (SELECT 1 FROM farmetrica.superadministradores sa WHERE sa.email=uc.email)
    AND (NOT $3::boolean OR (uc.rol IN ('farmacia','colaborador')
      AND uc.farmacias && $2::int[] AND uc.farmacias <@ $2::int[]
      AND NOT EXISTS (SELECT 1 FROM farmetrica.perfiles p
        WHERE p.id=uc.perfil_id AND p.permisos->'auditoria' ? 'ver')))`;
  const deletionScope=req=>[req.context.client.slug,req.context.allowedPharmacyIds,
    req.context.role==="gestor",asEmail(req.user.email)];
  app.get("/api/tenant/usuarios",...requireTenantManager(),async(req,res,next)=>{
    try{

      const {rows}=await pool.query(
        `SELECT uc.email,coalesce(a.nombre,'') AS name,uc.rol AS role,
          uc.perfil_id AS "profileId",p.nombre AS "profileName",
          uc.farmacias::text[] AS pharmacies,uc.activo AS active,
          uc.metodo_acceso AS "authType",
          (cr.email IS NOT NULL) AS "hasPassword",(${deletableMembershipSQL}) AS "canDelete"
         FROM farmetrica.usuario_clientes uc
         LEFT JOIN public.acceso_cuentas a ON a.email=uc.email
         LEFT JOIN farmetrica.perfiles p ON p.id=uc.perfil_id
         LEFT JOIN farmetrica.credenciales_locales cr ON cr.email=uc.email AND cr.activo=true
         WHERE uc.cliente_slug=$1 AND NOT uc.eliminado
          AND (NOT $3::boolean OR (uc.rol IN ('farmacia','colaborador')
            AND uc.farmacias && $2::int[]))
         ORDER BY uc.email`,
        deletionScope(req));
      res.json(rows);
    }catch(e){next(e);}
  });
  app.delete("/api/tenant/usuarios/:email",...requireTenantManager(),async(req,res,next)=>{
    const email=asEmail(req.params.email);
    if(!EMAIL.test(email)||email.length>254)return res.status(400).json({error:"Correo no válido"});
    try{
      const {rowCount}=await pool.query(`UPDATE farmetrica.usuario_clientes uc
        SET eliminado=true,activo=false,google_invitado=false,rol='colaborador',
            farmacias='{}',perfil_id=NULL,modulos=NULL,secciones=NULL
        WHERE uc.cliente_slug=$1 AND uc.email=$5 AND NOT uc.eliminado AND ${deletableMembershipSQL}`,
        [...deletionScope(req),email]);
      if(!rowCount)return res.status(404).json({error:"Usuario no encontrado o fuera de tu ámbito"});
      res.json({deleted:true});
    }catch(e){next(e)}
  });
  // Los módulos y pantallas se heredan del perfil global. El usuario solo
  // conserva su método de entrada, estado y farmacias autorizadas.
  app.put("/api/tenant/usuarios",...requireTenantManager(),async(req,res,next)=>{
    const email=asEmail(req.body?.email),name=String(req.body?.name||"").trim();
    const profileId=Number(req.body?.profileId);
    const pharmacies=req.body?.pharmacies,active=req.body?.active;
    const authType=req.body?.authType||"google";
    if(!EMAIL.test(email)||email.length>254||name.length>150||
      !Number.isSafeInteger(profileId)||profileId<=0||
      !["google","local"].includes(authType)||
      req.body?.modules!==undefined||req.body?.sections!==undefined||
      (req.body?.password!==undefined&&req.body.password!=="")||
      typeof active!=="boolean"||!Array.isArray(pharmacies)||pharmacies.length>100||
      pharmacies.some(id=>!/^[1-9]\d{0,8}$/.test(String(id))))
      return res.status(400).json({error:"Datos de usuario o perfil inválidos"});
    try{
      const {rows:profiles}=await pool.query(
        'SELECT id,clave,nombre,rol_base,modulos,secciones,permisos FROM farmetrica.perfiles WHERE id=$1',[profileId]);
      if(!profiles.length)return res.status(400).json({error:"Selecciona un perfil existente"});
      const profile=profiles[0],role=profile.rol_base;
      if(req.context.role==="gestor"&&explicitAuditGrant(profile.permisos))return res.status(403).json({error:"Solo un administrador puede asignar perfiles con acceso a Auditoría"});
      if(profile.clave==="superadministrador"){
        const {rows:superRows}=await pool.query(
          "SELECT 1 FROM farmetrica.superadministradores WHERE email=$1",[email]);
        if(!isSuper(req.user)||!superRows.length)
          return res.status(403).json({error:"El perfil de superadministrador solo corresponde a cuentas autorizadas"});
      }
      const ids=[...new Set(pharmacies.map(Number))];
      if(!["administrador","gestor"].includes(role)&&active&&!ids.length)
        return res.status(400).json({error:"Selecciona al menos una farmacia"});
      if(ids.some(id=>!req.context.pharmacies.some(p=>Number(p.id)===id)))
        return res.status(403).json({error:"No puedes asignar farmacias ajenas al cliente"});
      if(req.context.role==="gestor"&&!["farmacia","colaborador"].includes(role))
        return res.status(403).json({error:"Un gestor solo puede asignar perfiles de farmacia o colaborador"});
      const {rows:existing}=await pool.query(
        "SELECT uc.rol,uc.farmacias,uc.perfil_id,p.permisos AS profile_permissions FROM farmetrica.usuario_clientes uc LEFT JOIN farmetrica.perfiles p ON p.id=uc.perfil_id WHERE uc.cliente_slug=$1 AND uc.email=$2",
        [req.context.client.slug,email]);
      if(req.context.role==="gestor"&&existing.length&&
        (explicitAuditGrant(existing[0].profile_permissions)||!["farmacia","colaborador"].includes(existing[0].rol)||
         existing[0].farmacias.some(id=>!req.context.allowedPharmacyIds.includes(Number(id)))))
        return res.status(403).json({error:"No puedes modificar un usuario fuera de tu ámbito"});
      // Un gestor no puede conceder mediante un perfil permisos superiores a
      // los suyos. Editar datos sin cambiar perfil no modifica concesiones.
      if(req.context.role==="gestor"&&(!existing.length||Number(existing[0].perfil_id)!==profileId)){
        const {rows:available}=await pool.query(
          "SELECT modulo_clave AS id,habilitado AS enabled FROM farmetrica.cliente_modulos WHERE cliente_slug=$1",
          [req.context.client.slug]);
        const candidateModules=effectiveProfileModules(
          effectiveUserModules(available,profile.modulos),profile.permisos);
        const candidateSections=effectiveUserSections(candidateModules,profile.secciones);
        if(Object.entries(candidateModules).some(([key,allowed])=>allowed&&!req.context.modules[key])||
           Object.entries(candidateSections).some(([key,allowed])=>allowed&&!req.context.sections[key])||
           Object.entries(candidateModules).some(([key,enabled])=>enabled&&
             (profile.permisos?.[key]||[]).some(op=>!profileAllows(req.context.profilePermissions,key,op))))
          return res.status(403).json({error:"No puedes asignar un perfil con más permisos que los tuyos"});
      }
      if(authType==="local"){
        const {rows:others}=await pool.query(
          "SELECT 1 FROM farmetrica.usuario_clientes WHERE email=$1 AND cliente_slug<>$2 AND NOT eliminado AND metodo_acceso='local' LIMIT 1",
          [email,req.context.client.slug]);
        if(others.length)return res.status(409).json({
          error:"Esta dirección ya utiliza contraseña en otro cliente. Pide acceso mediante Google o utiliza otra dirección."});
      }
      const db=await pool.connect();
      let invite=false,committed=false;
      try{
        await db.query("BEGIN");
        const {rows:previous}=await db.query(
          "SELECT metodo_acceso,activo,eliminado FROM farmetrica.usuario_clientes WHERE email=$1 AND cliente_slug=$2 FOR UPDATE",
          [email,req.context.client.slug]);
        const mode=req.body?.mode;
        if(mode==="edit"&&(!previous.length||previous[0].eliminado)){
          await db.query("ROLLBACK");committed=true;
          return res.status(404).json({error:"Este usuario ya no está asignado al cliente"});
        }
        if(authType==="local"){
          const {rows:credential}=await db.query(
            "SELECT activo FROM farmetrica.credenciales_locales WHERE email=$1 FOR UPDATE",[email]);
          invite=!previous.length||previous[0].metodo_acceso!=="local"||
            !previous[0].activo||!credential.length||!credential[0].activo;
          if(invite&&!localInvitationsReady()){
            await db.query("ROLLBACK");committed=true;
            return res.status(503).json({
              error:"Para dar de alta usuarios con contraseña, configura SMTP y PUBLIC_APP_ORIGIN en el servidor."});
          }
        }
        await db.query(
          "INSERT INTO public.acceso_cuentas(email,nombre,rol,farmacias,activo) VALUES ($1,$2,$3,'{}',TRUE) ON CONFLICT(email) DO UPDATE SET nombre=EXCLUDED.nombre",
          [email,name,role]);
        const membership=await db.query(`
          INSERT INTO farmetrica.usuario_clientes AS uc
           (email,cliente_slug,rol,farmacias,activo,metodo_acceso,google_invitado,perfil_id,modulos,secciones)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL)
          ON CONFLICT(email,cliente_slug) DO UPDATE SET
           rol=EXCLUDED.rol,farmacias=EXCLUDED.farmacias,activo=EXCLUDED.activo,
           metodo_acceso=EXCLUDED.metodo_acceso,google_invitado=EXCLUDED.google_invitado,
           perfil_id=EXCLUDED.perfil_id,modulos=NULL,secciones=NULL,eliminado=false
           WHERE $9::text IS DISTINCT FROM 'create' OR uc.eliminado`,
          [email,req.context.client.slug,role,ids,active,authType,authType==="google",profileId,mode||null]);
        if(!membership.rowCount){
          await db.query("ROLLBACK");committed=true;
          return res.status(409).json({error:"Este correo ya está asignado. Abre el usuario desde el listado para editarlo."});
        }
        if(authType==="local"&&invite){
          const unknownPassword=randomBytes(32).toString("hex");
          const hash=await hashInternalPassword(unknownPassword);
          await db.query(
            "INSERT INTO farmetrica.credenciales_locales(email,password_hash,activo) VALUES($1,$2,true) ON CONFLICT(email) DO UPDATE SET password_hash=EXCLUDED.password_hash,activo=true,actualizado_en=now()",
            [email,hash]);
        }
        await db.query("COMMIT");committed=true;
      }catch(e){
        if(!committed)await db.query("ROLLBACK");
        return next(e);
      }finally{db.release();}
      const response={email,name,role,profileId,profileName:profile.nombre,
        pharmacies:ids.map(String),active,authType,invitationRequired:invite&&active,invitationSent:false};
      if(invite&&active){
        try{
          const sent=await sendLocalInvitation(email);
          response.invitationSent=Boolean(sent.sent);
          if(sent.recent)response.invitationMessage="Ya se envió una invitación recientemente. Comprueba el correo.";
        }catch(e){response.invitationMessage="Usuario guardado, pero no se pudo enviar la invitación. Reinténtalo desde el listado.";}
      }
      return res.json(response);
    }catch(e){next(e);}
  });
  app.post("/api/tenant/usuarios/:email/invitar",...requireTenantManager(),async(req,res,next)=>{
    const email=asEmail(req.params.email);
    if(!EMAIL.test(email)||email.length>254)return res.status(400).json({error:"Correo no válido"});
    if(!localInvitationsReady())
      return res.status(503).json({error:"Configura SMTP y PUBLIC_APP_ORIGIN para enviar invitaciones"});
    try{
      const scopeManager=req.context.role==="gestor";
      const {rows}=await pool.query(
        `SELECT uc.email FROM farmetrica.usuario_clientes uc
        WHERE uc.cliente_slug=$1 AND uc.email=$2 AND uc.activo=true AND uc.metodo_acceso='local'
         AND (NOT $4::boolean OR (uc.rol IN ('farmacia','colaborador')
            AND uc.farmacias && $3::int[] AND NOT EXISTS (SELECT 1 FROM farmetrica.perfiles p WHERE p.id=uc.perfil_id AND p.permisos->'auditoria' ? 'ver')))`,
        [req.context.client.slug,email,req.context.allowedPharmacyIds,scopeManager]);
      if(!rows.length)return res.status(404).json({error:"Usuario sin acceso con contraseña o fuera de tu ámbito"});
      const result=await sendLocalInvitation(email);
      res.json({sent:result.sent,message:result.sent?
        "Invitación enviada. El enlace caduca en 30 minutos.":
        "Ya se ha enviado un enlace recientemente. Comprueba el correo."});
    }catch(e){next(e)}
  });
  return {requireTenant,requireTenantAdmin,requireTenantManager,requireTenantModule,resolveTenant:resolve};
}
function validatePharmacy(body){
  const name=String(body?.name||"").trim(),city=String(body?.city||"").trim();
  const sourceCode=String(body?.sourceCode||"").trim().toUpperCase();
  const sourceHost=String(body?.sourceHost||"").trim();
  const sourceDatabase=String(body?.sourceDatabase||"Farmatic").trim();
  if(!name||name.length>150||city.length>150||!/^[A-Z0-9_-]{2,16}$/.test(sourceCode)||
    sourceHost.length>255||!sourceDatabase||sourceDatabase.length>100||
    typeof body?.active!=="boolean")throw Error("Revisa los campos de la farmacia");
  return {name,city,sourceCode,sourceHost:sourceHost||null,sourceDatabase,active:body.active};
}

