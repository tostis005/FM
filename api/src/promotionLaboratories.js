import {laboratoryAllowedSites} from "./laboratoryOptionCache.js";
export function setupPromotionLaboratories(app,pool,{requireTenantModule,readLaboratoryOptions}){
 app.get("/api/tenant/promociones/laboratorios",...requireTenantModule("promociones"),async(req,res,next)=>{
  if(!["gestor","administrador","superadministrador"].includes(req.context.role))
   return res.status(403).json({error:"Sin permiso para editar promociones"});
  try{
   const items=await readLaboratoryOptions(pool,req.context,laboratoryAllowedSites(req.context));
   return res.json({items:items.map(({key,name})=>({key,name}))});
  }catch(error){return next(error);}
 });
}
