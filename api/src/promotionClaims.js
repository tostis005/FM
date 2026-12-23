import express from "express";
import {createHash} from "node:crypto";
import {recordAudit} from "./activityAudit.js";
import {profileAllows} from "./profilePolicy.js";
import {laboratoryAllowedSites} from "./laboratoryOptionCache.js";
import {CLAIM_ID,parseClaimUpload,claimPaymentsValid} from "./promotionClaimsRules.js";

const ROOT="/api/tenant/abonos-laboratorio";
const ROLE=new Set(["gestor","administrador","superadministrador"]);
const SCHEMA=/^[a-z][a-z0-9_]{1,62}$/;
const FIELDS=`id::text,promocion_id AS "promotionId",concepto AS concept,
 laboratorio_clave AS "laboratoryKey",laboratorio_nombre AS "laboratory",
 periodo_desde::text AS "from",periodo_hasta::text AS "to",
 importe_centimos AS "amountCents",abonado_centimos AS "paidCents",estado AS status,
 notas AS notes,archivo_nombre AS "fileName",octet_length(archivo) AS "fileSize",
 creado_en AS "createdAt",actualizado_en AS "updatedAt",fecha_envio::text AS "sentOn",pagos AS payments,revision`;
const fail=(res,error,status=400)=>res.status(status).json({error});
const handler=fn=>async(req,res,next)=>{
 try{return await fn(req,res);}catch(e){if(e.type==="entity.too.large")return fail(res,"El justificante supera 15 MB",413);next(e);}
};
const allowed=(req,action)=>req.context.role==="superadministrador"||profileAllows(req.context.profilePermissions,"promociones",action);

export function setupPromotionClaims(app,pool,{requireTenantModule,readLaboratoryOptions}){
 const access=[...requireTenantModule("promociones"),(req,res,next)=>{
  if(!ROLE.has(req.context.role)||req.context.client.demo||
    (req.context.role!=="superadministrador"&&!req.context.sections?.["seguimiento-global"]))
    return fail(res,"No tienes acceso al seguimiento de abonos",403);
  next();
 }];
 const operation=action=>(req,res,next)=>allowed(req,action)?next():fail(res,"Tu perfil no permite esta operación",403);
 const raw=express.raw({type:"application/octet-stream",limit:"15mb"});
 const upload=(req,res,next)=>raw(req,res,e=>e?.type==="entity.too.large"?fail(res,"El justificante supera 15 MB",413):next(e));
 const getClaim=async(slug,id)=>{
  const {rows}=await pool.query(`SELECT ${FIELDS} FROM farmetrica.abonos_laboratorio WHERE cliente_slug=$1 AND id=$2`,[slug,id]);
  return rows[0];
 };
 async function resolveLab(req,key,stored){
  // Conservar un nombre histórico en una reclamación ya registrada, incluso si
  // luego se fusiona el laboratorio. Las nuevas altas usan el maestro vigente.
  if(stored?.laboratoryKey===key)return stored.laboratory;
  const items=await readLaboratoryOptions(pool,req.context,laboratoryAllowedSites(req.context));
  return items.find(item=>item.key===key)?.name||null;
 }
 app.get(ROOT,...access,handler(async(req,res)=>{
  const {rows}=await pool.query(`SELECT ${FIELDS} FROM farmetrica.abonos_laboratorio
   WHERE cliente_slug=$1 ORDER BY actualizado_en DESC,id`,[req.context.client.slug]);
  res.json({items:rows});
 }));
 app.post(ROOT,...access,operation("crear"),upload,handler(async(req,res)=>{
  const parsed=parseClaimUpload(req);
  if(!parsed)return fail(res,"Revisa laboratorio, importe, estado, fechas y justificante (máximo 15 MB)");
  const {data:d,file}=parsed,slug=req.context.client.slug;
  if(!claimPaymentsValid(d))return fail(res,"Revisa fecha de envío y desglose de abonos");
  let concept=d.concept;
  if(d.promotionId){
   const schema=req.context.client.schema;
   if(!SCHEMA.test(schema))return fail(res,"Cliente no válido");
   const {rows}=await pool.query(`SELECT documento FROM "${schema}".fm_promociones WHERE id=$1`,[d.promotionId]);
   const p=rows[0]?.documento;
   if(!p||(!["Activa","Finalizada"].includes(p.status)&&!p.closedAt&&!p.closedOn))return fail(res,"Selecciona una promoción publicada del cliente");
   if(Object.keys(p.targets||{}).some(id=>!req.context.allowedPharmacyIds.map(String).includes(id)))
    return fail(res,"La promoción incluye farmacias fuera de tu ámbito",403);
   // Las reclamaciones antiguas se mantienen. Una nueva promoción se materializa
   // una sola vez; la clave estable evita duplicados ante altas simultáneas.
   const existing=await pool.query("SELECT id FROM farmetrica.abonos_laboratorio WHERE cliente_slug=$1 AND promocion_id=$2 LIMIT 1",[slug,d.promotionId]);
   if(existing.rows.length)return fail(res,"Esta promoción ya tiene seguimiento. Actualiza el listado.",409);
   const hex=createHash("sha256").update(JSON.stringify([slug,d.promotionId])).digest("hex").slice(0,32);
   d.id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
   concept=String(p.name||"").trim();
   if(!concept||concept.length>250)return fail(res,"La promoción no tiene un nombre válido");
  }
  const lab=await resolveLab(req,d.laboratoryKey);
  if(!lab)return fail(res,"Selecciona un laboratorio válido del maestro");
  const {rows}=await pool.query(`INSERT INTO farmetrica.abonos_laboratorio
   (cliente_slug,id,promocion_id,concepto,laboratorio_clave,laboratorio_nombre,periodo_desde,periodo_hasta,
    importe_centimos,abonado_centimos,estado,notas,archivo_nombre,archivo,creado_por,actualizado_por,fecha_envio,pagos)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16,$17::jsonb)
   ON CONFLICT(cliente_slug,id) DO NOTHING RETURNING ${FIELDS}`,
   [slug,d.id,d.promotionId,concept,d.laboratoryKey,lab,d.from,d.to,d.amountCents,d.paidCents,d.status,d.notes,file.name,file.bytes,req.user.email,d.sentOn,JSON.stringify(d.payments||[])]);
  if(!rows.length)return fail(res,"El abono ya se guardó. Actualiza el listado antes de volver a intentarlo",409);
  res.status(201).json({item:rows[0]});
 }));
 app.put(ROOT+"/:id",...access,operation("editar"),upload,handler(async(req,res)=>{
  if(!CLAIM_ID.test(req.params.id))return fail(res,"Abono no válido");
  const parsed=parseClaimUpload(req,{editing:true});
  if(!parsed||parsed.data.id!==req.params.id)return fail(res,"Revisa los datos del abono");
  const {data:d,file}=parsed,slug=req.context.client.slug;
  const stored=await getClaim(slug,d.id);
  if(!stored)return fail(res,"Abono no encontrado",404);
  if(stored.revision!==d.revision)return fail(res,"Otra persona ha modificado este abono. Actualiza el listado y vuelve a intentarlo",409);
  if(stored.promotionId!==d.promotionId)return fail(res,"No se puede cambiar el origen de un abono");
  if(!claimPaymentsValid(d,stored))return fail(res,"Revisa fecha de envío y desglose de abonos; no se pueden alterar pagos registrados");
  const concept=stored.promotionId?stored.concept:d.concept;
  if(!concept)return fail(res,"Indica el concepto");
  const lab=await resolveLab(req,d.laboratoryKey,stored);
  if(!lab)return fail(res,"Selecciona un laboratorio válido del maestro");
  const {rows}=await pool.query(`UPDATE farmetrica.abonos_laboratorio SET
   concepto=$3,laboratorio_clave=$4,laboratorio_nombre=$5,periodo_desde=$6,periodo_hasta=$7,
   importe_centimos=$8,abonado_centimos=$9,estado=$10,notas=$11,
   archivo_nombre=COALESCE($12,archivo_nombre),archivo=COALESCE($13,archivo),
   actualizado_por=$14,actualizado_en=now(),revision=revision+1,fecha_envio=COALESCE($16,fecha_envio),pagos=COALESCE($17::jsonb,pagos)
   WHERE cliente_slug=$1 AND id=$2 AND revision=$15 RETURNING ${FIELDS}`,
   [slug,d.id,concept,d.laboratoryKey,lab,d.from,d.to,d.amountCents,d.paidCents,d.status,d.notes,file?.name??null,file?.bytes??null,req.user.email,d.revision,d.sentOn,d.payments===undefined?null:JSON.stringify(d.payments)]);
  if(!rows.length)return fail(res,"Otra persona ha modificado este abono. Actualiza el listado y vuelve a intentarlo",409);
  res.json({item:rows[0]});
 }));
 app.get(ROOT+"/:id/justificante",...access,operation("exportar"),handler(async(req,res)=>{
  if(!CLAIM_ID.test(req.params.id))return fail(res,"Abono no válido");
  const {rows}=await pool.query("SELECT archivo_nombre,archivo FROM farmetrica.abonos_laboratorio WHERE cliente_slug=$1 AND id=$2",
   [req.context.client.slug,req.params.id]);
  if(!rows.length)return fail(res,"Justificante no encontrado",404);
  const file=rows[0];
  await recordAudit(pool,req,{action:"document_download",section:"promociones-abonos",severity:"high",detail:"Justificante de abono "+req.params.id,bytes:file.archivo.length});
  res.set("Content-Type","application/octet-stream");
  res.set("X-Content-Type-Options","nosniff");
  res.set("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(file.archivo_nombre).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16)));
  res.set("Content-Length",String(file.archivo.length));
  res.end(file.archivo);
 }));
}
