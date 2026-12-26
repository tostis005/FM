export const CLAIM_MAX_BYTES=15*1024*1024;
export const CLAIM_STATES=["pendiente","reclamado","parcial","abonado","rechazado"];
export const CLAIM_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LAB_KEY=/^P:[1-9][0-9]{0,17}$/;
const FILE_EXTENSION=/\.(pdf|xlsx|xls|csv|zip|png|jpe?g|docx|txt)$/i;
const trim=v=>typeof v==="string"?v.trim():"";
const validDay=v=>v===""||(/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
const cents=v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647;
export const CLAIM_METHODS=["cuenta","producto","factura","otro"];
export function normalizeClaimPayments(value){
 if(!Array.isArray(value)||value.length>40)return null;
 const result=[];
 for(const p of value){
  if(!p||!cents(p.amountCents)||p.amountCents===0||!p.date||!validDay(p.date)||!CLAIM_METHODS.includes(p.method))return null;
  result.push({date:p.date,method:p.method,amountCents:p.amountCents});
 }
 return result;
}
export function claimPaymentsValid(d,stored=null){
 const old=stored?.payments||[],next=d.payments??old;
 const previous=stored?.paidCents||0;
 // El formulario sencillo registra el total recibido, sin inventar fechas ni
 // modalidades. Los pagos desglosados históricos siguen siendo inmutables.
 if(d.payments===undefined){
  const sent=d.sentOn??stored?.sentOn??null;
  if(d.paidCents<old.reduce((sum,p)=>sum+p.amountCents,0))return false;
  if(d.status==="pendiente"&&(sent||d.paidCents))return false;
  if(d.sentOn&&old.some(p=>p.date<d.sentOn))return false;
  return true;
 }
 const legacy=previous-old.reduce((sum,p)=>sum+p.amountCents,0);
 if(legacy<0||next.length<old.length||old.some((p,i)=>p.date!==next[i].date||p.method!==next[i].method||p.amountCents!==next[i].amountCents))return false;
 const added=next.slice(old.length);
 const sent=d.sentOn??stored?.sentOn??null;
 if(added.length&&(!sent||added.some(p=>p.date<sent)))return false;
 if(d.sentOn&&next.some(p=>p.date<d.sentOn))return false;
 if(d.status==="pendiente"&&(sent||d.paidCents))return false;
 if(d.status==="reclamado"&&!sent&&(!stored||stored.status!=="reclamado"))return false;
 return legacy+next.reduce((sum,p)=>sum+p.amountCents,0)===d.paidCents;
}
export function claimFileName(name){
 const value=trim(name);
 return value.length<=220&&FILE_EXTENSION.test(value)&&!/[\\/\x00-\x1f\x7f]/.test(value)?value:null;
}
export function normalizeClaimBody(body,{editing=false}={}){
 if(!body||typeof body!=="object"||Array.isArray(body))return null;
 const id=trim(body.id),promotionId=trim(body.promotionId),concept=trim(body.concept),
  laboratoryKey=trim(body.laboratoryKey),from=trim(body.from),to=trim(body.to),
  notes=trim(body.notes),status=trim(body.status);
 const amount=body.amountCents,paid=body.paidCents;
 const sentOn=trim(body.sentOn),payments=body.payments===undefined?undefined:normalizeClaimPayments(body.payments);
 if(!validDay(sentOn)||payments===null)return null;
 if(!CLAIM_ID.test(id)||promotionId.length>120||(!editing&&!promotionId&&!concept)||
  concept.length>250||(!LAB_KEY.test(laboratoryKey)&&(!promotionId||laboratoryKey))||
  !validDay(from)||!validDay(to)||(from&&to&&from>to)||notes.length>1000||
  (amount!==null&&(!cents(amount)||amount===0))||!cents(paid)||paid>(amount??0)||!CLAIM_STATES.includes(status)||
  (editing&&(!Number.isSafeInteger(body.revision)||body.revision<1)))return null;
 if(status==="abonado"?amount===null||paid!==amount:status==="parcial"?paid<=0||paid>=amount:paid!==0)return null;
 return {id,promotionId:promotionId||null,concept,laboratoryKey:laboratoryKey||null,from:from||null,to:to||null,
  notes,status,sentOn:sentOn||null,payments,amountCents:amount,paidCents:paid,revision:editing?body.revision:null};
}
export function parseClaimUpload(req,{editing=false}={}){
 let raw=req.body,file=null;
 if(Buffer.isBuffer(raw)){
  if(!raw.length||raw.length>CLAIM_MAX_BYTES)return null;
  let metadata;
  try{metadata=JSON.parse(decodeURIComponent(req.get("x-claim-metadata")||""));}catch{return null;}
  const name=claimFileName(metadata?.fileName);
  if(!name)return null;
  file={name,bytes:raw};raw=metadata;
 }
 const data=normalizeClaimBody(raw,{editing});
 return data?{data,file}:null;
}


export function claimDocumentValid(d,file,stored=null){
 // Pending drafts can exist without a document, including manual ones.
 // Any new send or payment must retain or attach proof of what was sent.
 const hasFile=Boolean(file||stored?.fileName);
 if(d.status==="pendiente")return !d.sentOn;
 if(d.status==="rechazado")return !d.sentOn||hasFile;
 return hasFile&&Boolean(d.sentOn||stored?.sentOn||
  (stored&&stored.status!=="pendiente"&&stored.fileName));
}
