export const CLAIM_MAX_BYTES=15*1024*1024;
export const CLAIM_STATES=["pendiente","reclamado","parcial","abonado","rechazado"];
export const CLAIM_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LAB_KEY=/^P:[1-9][0-9]{0,17}$/;
const FILE_EXTENSION=/\.(pdf|xlsx|xls|csv|zip|png|jpe?g|docx|txt)$/i;
const trim=v=>typeof v==="string"?v.trim():"";
const validDay=v=>v===""||(/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v);
const cents=v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647;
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
 if(!CLAIM_ID.test(id)||promotionId.length>120||(!editing&&!promotionId&&!concept)||
  concept.length>250||!LAB_KEY.test(laboratoryKey)||
  !validDay(from)||!validDay(to)||(from&&to&&from>to)||notes.length>1000||
  !cents(amount)||amount===0||!cents(paid)||paid>amount||!CLAIM_STATES.includes(status)||
  (editing&&(!Number.isSafeInteger(body.revision)||body.revision<1)))return null;
 if(status==="abonado"?paid!==amount:status==="parcial"?paid<=0||paid>=amount:paid!==0)return null;
 return {id,promotionId:promotionId||null,concept,laboratoryKey,from:from||null,to:to||null,
  notes,status,amountCents:amount,paidCents:paid,revision:editing?body.revision:null};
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
 return data&&(editing||file)?{data,file}:null;
}
