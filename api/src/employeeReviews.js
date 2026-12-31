// Datos de gestión separados de las consultas de ventas y sus cachés.
const fields=new Set(["joined","category","site","rotation","notes","extra","extraLabel","paidThrough",
 ...Array.from({length:12},(_,i)=>"month"+i),
 ...[1,2].flatMap(h=>["goal","result","award",...Array.from({length:3},(_,i)=>["target"+i,"bonus"+i]).flat()].map(k=>h+"_"+k))]);
export function setupEmployeeReviews(app,pool,{requireTenantAdmin}){
 let initialized;
 const path="/api/tenant/empleados/evaluacion";
 const handler=write=>async(req,res,next)=>{
  try{
   res.setHeader("Cache-Control","private, no-store");
   const c=req.context,{site,seller,year}=req.query;
   if(c.client.demo||!["administrador","superadministrador"].includes(c.role)||
    (c.role!=="superadministrador"&&(!c.modules?.ventas||!c.sections?.ventas))||
    !c.allowedPharmacyIds.map(Number).includes(Number(site)))return res.status(403).json({error:"Acceso restringido"});
   if(typeof seller!=="string"||!seller.trim()||seller.length>120||!/^\d{4}$/.test(year)||!/^\d+$/.test(site))
    return res.status(400).json({error:"Ficha no válida"});
   const args=[c.client.slug,Number(site),seller.trim(),Number(year)];
   const {data,version}=req.body||{};
   if(write&&(!Number.isSafeInteger(version)||version<0||!data||typeof data!=="object"||Array.isArray(data)||
    Object.entries(data).some(([k,v])=>!fields.has(k)||typeof v!=="string"||v.length>2000||
     (/^(month|extra$|\d+_(bonus|award|target))/.test(k)&&v!==""&&!/^\d{1,8}(\.\d{1,2})?$/.test(v))||
     (k==="paidThrough"&&v!==""&&!/^(0|[1-9]|1[012])$/.test(v)))))
    return res.status(400).json({error:"Revisa los campos y los importes de la ficha"});
   initialized??=pool.query(`CREATE TABLE IF NOT EXISTS farmetrica.employee_reviews(
    tenant text NOT NULL,site bigint NOT NULL,seller text NOT NULL,year int NOT NULL,
    data jsonb NOT NULL,version bigint NOT NULL,PRIMARY KEY(tenant,site,seller,year))`)
    .catch(e=>{initialized=null;throw e});
   await initialized;
   const where="tenant=$1 AND site=$2 AND seller=$3 AND year=$4";
   const {rows}=!write?await pool.query("SELECT data,version FROM farmetrica.employee_reviews WHERE "+where,args):
    version===0?await pool.query("INSERT INTO farmetrica.employee_reviews(tenant,site,seller,year,data,version) VALUES($1,$2,$3,$4,$5,1) ON CONFLICT DO NOTHING RETURNING data,version",[...args,data]):
    await pool.query("UPDATE farmetrica.employee_reviews SET data=$5,version=version+1 WHERE "+where+" AND version=$6 RETURNING data,version",[...args,data,version]);
   if(write&&!rows.length)return res.status(409).json({error:"Otra persona ha actualizado esta ficha. Vuelve a abrirla antes de guardar."});
   return res.json({data:rows[0]?.data||{},version:Number(rows[0]?.version||0)});
  }catch(e){next(e)}
 };
 app.get(path,...requireTenantAdmin(),handler(false));
 app.put(path,...requireTenantAdmin(),handler(true));
}
