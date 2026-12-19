// Compatibilidad con campañas importadas: el nombre visible estaba en
// laboratory y/o subtitle. La identidad P:... se conserva para informes.
export function promotionLaboratoryName(p){
 return String(p?.laboratory||p?.subtitle||"").trim();
}
export function normalizedPromotionLaboratory(name){
 return String(name||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"")
  .toUpperCase().replace(/[^A-Z0-9]+/g," ").trim()
  .replace(/(?:\s+(?:S A U|S L U|S L|S A|SAU|SLU|SL|SA))$/,"").trim()
  .replace(/^(?:LABORATORIOS|LABORATORIO|LABS|LAB)\s+/,"").trim();
}
// Sólo resolver coincidencia inequívoca del maestro. Nunca adivinar por
// subcadenas ni cambiar una identidad que ya fue seleccionada.
export function matchPromotionLaboratory(p,items){
 if(p?.laboratoryKey)return items.find(item=>item.key===p.laboratoryKey)||null;
 const name=normalizedPromotionLaboratory(promotionLaboratoryName(p));
 if(!name)return null;
 const matches=items.filter(item=>normalizedPromotionLaboratory(item.name)===name);
 return matches.length===1?matches[0]:null;
}
export function promotionLaboratoryOptions(promotions){
 const byName=new Map();
 for(const p of promotions){
  const name=promotionLaboratoryName(p),key=normalizedPromotionLaboratory(name);
  if(key&&!byName.has(key))byName.set(key,{key,name});
 }
 return [...byName.values()].sort((a,b)=>a.name.localeCompare(b.name,"es"));
}
