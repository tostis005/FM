// Comprobación operativa voluntaria, únicamente agregados, sin datos de tickets,
// CN, usuarios ni nombres de laboratorios en el registro de despliegue.
import pg from "pg";
import {readPromotionTicketDetail} from "./promotionTicketDetail.js";
import {readUnifiedLaboratoryOptions} from "./unifiedSuppliers.js";
import {laboratoryAllowedSites} from "./laboratoryOptionCache.js";
if(process.env.FM_PROMOTION_TICKET_CHECK!=="1"||!process.env.DATABASE_URL)throw Error("Auditoría no autorizada");
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:3,
 connectionTimeoutMillis:5000,query_timeout:35000,statement_timeout:30000,
 options:"-c default_transaction_read_only=on -c lock_timeout=3s"});
try{
 const {rows:[client]}=await pool.query("SELECT slug,esquema_datos AS schema FROM farmetrica.clientes WHERE slug='ampedia'");
 if(!client||!/^[a-z][a-z0-9_]{1,62}$/.test(client.schema))throw Error("Cliente no disponible");
 const {rows:sites}=await pool.query("SELECT id,tipo_establecimiento FROM farmetrica.farmacias WHERE cliente_slug=$1 AND activo",[client.slug]);
 const context={client,role:"administrador",allowedPharmacyIds:sites.filter(s=>s.tipo_establecimiento!=="almacen").map(s=>s.id),
  warehouses:sites.filter(s=>s.tipo_establecimiento==="almacen").map(s=>({id:s.id,active:true}))};
 const {rows:campaigns}=await pool.query(`SELECT documento FROM "${client.schema}".fm_promociones
  WHERE jsonb_typeof(documento->'cns')='array' AND jsonb_array_length(documento->'cns') BETWEEN 1 AND 1000
  ORDER BY CASE WHEN jsonb_array_length(documento->'cns')=267 THEN 0 ELSE 1 END,actualizado_en DESC LIMIT 15`);
 const candidates=campaigns.map(r=>r.documento).filter(p=>/^20\d{2}-\d{2}-\d{2}$/.test(p.start||"")&&
  /^20\d{2}-\d{2}-\d{2}$/.test(p.end||"")&&p.start<=p.end&&new Date(p.end)-new Date(p.start)<=366*86400000);
 const sample=candidates[0];if(!sample)throw Error("Sin promoción de muestra con fechas");
 const cns=[...new Set(sample.cns.filter(cn=>typeof cn==="string"&&/^\d{6}$/.test(cn)))];
 if(!cns.length)throw Error("Sin CN de muestra válidos");
 const labs=await readUnifiedLaboratoryOptions(pool,context,laboratoryAllowedSites(context));
 if(!labs.length)throw Error("Catálogo maestro vacío");
 console.log("PROMOTION_LABORATORIES_OK",JSON.stringify({laboratoryCount:labs.length}));
 for(const codes of [cns.slice(0,10),...(cns.length>10?[cns]:[])]){
  const started=Date.now();
  console.log("PROMOTION_TICKETS_START",JSON.stringify({cnCount:codes.length,days:Math.round((new Date(sample.end)-new Date(sample.start))/86400000)+1}));
  const data=await readPromotionTicketDetail(pool,context,{start:sample.start,end:sample.end,cns:codes,includeWarehouses:true,limit:25});
  console.log("PROMOTION_TICKETS_OK",JSON.stringify({cnCount:codes.length,lines:data.total,pageRows:data.rows.length,elapsedMs:Date.now()-started,warning:Boolean(data.warning)}));
 }
}catch(error){console.error("PROMOTION_TICKET_AUDIT_FAILED",error.code||error.name);process.exitCode=1;}
finally{await pool.end();}
