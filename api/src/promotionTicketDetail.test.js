import test from "node:test";
import assert from "node:assert/strict";
import {setupPromotionTicketDetail,promotionTicketQuery,readPromotionTicketDetail} from "./promotionTicketDetail.js";
const context={client:{slug:"ampedia",schema:"ampedia"},role:"administrador",allowedPharmacyIds:[1,5],
 warehouses:[{id:"6",active:true},{id:"7",active:false}]};
const options={start:"2026-11-01",end:"2026-11-30",cns:["123456","234567"]};
test("acota líneas por CN y ERP, autoriza farmacias y obtiene total exacto y página en una consulta",()=>{
 const query=promotionTicketQuery(context,{...options,orderBy:"net",orderDir:"asc",columnFilters:{cn:["123456"],pharmacy:["1"]},offset:25,limit:25},[{cn:"123456",key:"1|ERP"}]);
 assert.match(query.text,/candidate_lines AS MATERIALIZED/);
 assert.match(query.text,/JOIN article_keys k ON k.pharmacy_id=f.id AND k.article_id=l.article_id/);
 const large=promotionTicketQuery(context,{...options,plan:"headers"},[]);
 assert.match(large.text,/scoped_headers AS MATERIALIZED/);
 assert.match(large.text,/JOIN scoped_headers h ON h.pharmacy_id=l.pharmacy_id/);
 assert.match(query.text,/JOIN LATERAL/);
 assert.match(query.text,/count\(\*\)::int/);
 assert.match(query.text,/ORDER BY "_sort" ASC/);
 assert.deepEqual(query.values.slice(8),[["123456","234567","ERP"],"ampedia",[1,5],["123456"],["1|ERP"],["1"],25,25]);
 assert.throws(()=>promotionTicketQuery(context,{...options,orderBy:"net; DROP",orderDir:"asc"},[]));
});
test("el almacén solo entra en el ámbito autorizado, y conserva el total aunque la página esté vacía",async()=>{
 const pool={async query(){return {rows:[{present:false}]}}};
 let query;
 const result=await readPromotionTicketDetail(pool,context,{...options,includeWarehouses:true,offset:50},{queryPage:async(_pool,q)=>{
  query=q;return {rows:[{_total:12,pharmacyId:null}]};
 }});
 assert.deepEqual(query.values[10],[1,5,6]);
 assert.equal(result.total,12);assert.deepEqual(result.rows,[]);
});
test("valida filtros y devuelve un mensaje recuperable para timeout de PostgreSQL",async()=>{
 let handler;
 setupPromotionTicketDetail({post(_path,...handlers){handler=handlers.at(-1)}},{query:async()=>{
  throw Object.assign(Error("statement timeout"),{code:"57014"});
 }},{requireTenantModule:()=>[]});
 async function run(body,ctx=context){
  let status=200,data;
  const res={status(n){status=n;return res},json(x){data=x;return res}};
  await handler({body,context:ctx},res,e=>{throw e});return {status,data};
 }
 assert.equal((await run({...options,cn:"123456",farmaciaId:"1"})).status,504);
 assert.equal((await run({...options,cn:"99"})).status,400);
 assert.equal((await run({...options,includeWarehouses:true},{...context,role:"farmacia"})).status,403);
});
