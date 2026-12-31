import {ReportExport,ExportScope} from "./ReportExport.jsx";
import React,{useMemo,useRef,useState} from "react";
import {Download} from "lucide-react";
import {downloadTableCSV} from "./tableExport.js";
import {filterSortRows,pageRows} from "./listLogic.js";
import {MultiSelectFilter} from "./MultiSelectFilter.jsx";
import {LoadingPanel,LoadingFrame} from "./LoadingState.jsx";
import HorizontalTableScroll from "./HorizontalTableScroll.jsx";
import {integer} from "./localeES.js";
import {filterModeForColumn} from "./tableFilterModes.js";
import {isPharmacyColumn} from "./pharmacyPresentation.js";
import {useSinglePharmacy} from "./PharmacyPresentationContext.jsx";

// Tablas consistentes para promociones, farmacias, usuarios y accesos.
// La búsqueda por cabecera, ordenación y paginación operan sobre todos los
// registros de la tabla, no sobre la página visible.
export const PAGE_SIZES=[10,25,50,100];
export function ListPagination({total,page,pageSize,onPageChange,onPageSizeChange,label="registros",loading=false,pageSizes=PAGE_SIZES}){
  // pageSize=0: todas las filas (solo cuando el consumidor lo ofrece).
  const all=pageSize===0;
  const pages=all?1:Math.max(1,Math.ceil(total/pageSize));
  const current=all?0:Math.max(0,Math.min(page,pages-1));
  return <div className="list-pagination" aria-label={"Paginación de "+label}>
    <span className="list-page-count">{integer(total?(all?1:current*pageSize+1):0)}–{integer(all?total:Math.min((current+1)*pageSize,total))} de {integer(total)} {label}</span>
    <label className="list-page-size">Por página
      <select value={pageSize} onChange={e=>onPageSizeChange(Number(e.target.value))} aria-label={"Registros por página de "+label}>
        {pageSizes.map(n=><option value={n} key={n}>{n===0?"Todas":n}</option>)}
      </select>
    </label>
    {!all&&<div className="list-page-buttons">
      <button type="button" disabled={current===0||loading} onClick={()=>onPageChange(0)} aria-label="Primera página">«</button>
      <button type="button" disabled={current===0||loading} onClick={()=>onPageChange(current-1)}>Anterior</button>
      <span>Página {integer(current+1)} de {integer(pages)}</span>
      <button type="button" disabled={current>=pages-1||loading} onClick={()=>onPageChange(current+1)}>Siguiente</button>
      <button type="button" disabled={current>=pages-1||loading} onClick={()=>onPageChange(pages-1)} aria-label="Última página">»</button>
    </div>}
  </div>;
}
export default function ListTable({heading,beforeTable,visualTable=false,rows,summaryRow,columns:providedColumns,rowKey,onRowClick,emptyText="No hay registros",label="registros",tableClass="",loading=false,loadingLabel="Cargando registros…",defaultSort=null,sort:serverSort,onSortChange,serverFilters=null,onServerFiltersChange=null,filterOptions=null,serverPagination=null,selection=null,showExport=true,onExport=null,exportFileName="",renderExpandedRow=null,expandedRowKeys=[],initialPageSize=50,pageSizes=PAGE_SIZES,paginationScroll="page"}){
  const singlePharmacy=useSinglePharmacy();
  // La farmacia sigue en los datos y el API; sólo desaparece su columna de la vista.
  const columns=useMemo(()=>singlePharmacy?providedColumns.filter(col=>!isPharmacyColumn(col)):providedColumns,
    [providedColumns,singlePharmacy]);
  const [localFilters,setLocalFilters]=useState({});
 const remotelyFiltered=serverFilters!==null&&typeof onServerFiltersChange==="function";
 const filters=remotelyFiltered?serverFilters:localFilters;
  const [localSort,setLocalSort]=useState(defaultSort);
  const remote=serverSort!==undefined&&typeof onSortChange==="function";
  const sort=remote?serverSort:localSort;
  const tableScroll=useRef(null);
  const [page,setPage]=useState(0);
  const [pageSize,setPageSize]=useState(initialPageSize);
  const externalPage=Boolean(serverPagination);
  // No mostrar contadores de "0 de 0" hasta que termine la primera consulta.
  const initialLoading=loading&&!(rows||[]).length;
  const activeSize=externalPage?serverPagination.pageSize:pageSize;
  // Con paginación remota, SQL ya ordenó el universo antes de LIMIT/OFFSET.
  // Ordenar solamente la respuesta truncada produciría resultados engañosos.
  const filtered=useMemo(()=>remotelyFiltered?rows:filterSortRows(rows,columns,filters,remote?null:sort),
    [rows,columns,filters,sort,remote,remotelyFiltered]);
  const selected=new Set(selection?.selectedKeys||[]);
  const allFilteredKeys=filtered.map(row=>String(rowKey(row)));
  const allSelected=allFilteredKeys.length>0&&allFilteredKeys.every(key=>selected.has(key));
  const toggleSelection=key=>selection?.onChange?.(selected.has(key)?
   [...selected].filter(id=>id!==key):[...selected,key]);
  const selectFiltered=checked=>{
   const ids=new Set(selected);
   for(const key of allFilteredKeys){if(checked)ids.add(key);else ids.delete(key);}
   selection?.onChange?.([...ids]);
  };
  const {page:safePage,items:slice}=externalPage?
    {page:Math.max(0,serverPagination.page-1),items:filtered}:
    pageRows(filtered,page,activeSize);
  // Volver al comienzo de la página al paginar o cambiar cuántas filas se ven.
  // Sin ello se conserva el scroll al fondo de la tabla y parece vacía.
  const showPageStart=()=>{
   const node=tableScroll.current;
   if(paginationScroll!=="table"){
    if(typeof window!=="undefined")window.scrollTo({top:0,behavior:"instant"});
    return;
   }
   if(!node)return;
   // Mantener el desplazamiento horizontal y llevar a la vista la tabla, no el inicio del informe.
   node.scrollTop=0;
   node.scrollIntoView({block:"start",inline:"nearest",behavior:"instant"});
  };
  const goToPage=next=>{
   if(externalPage)serverPagination.onPageChange(next+1);
   else setPage(next);
   showPageStart();
  };
  const changePageSize=n=>{
   if(externalPage)serverPagination.onPageSizeChange(n);
   else{setPageSize(n);setPage(0)}
   showPageStart();
  };
  const changeFilter=(key,value)=>{
  const next={...filters,[key]:value};
  if(remotelyFiltered)onServerFiltersChange(next);
  else setLocalFilters(next);
  if(!externalPage)setPage(0);
 };
  const changeSort=key=>{
    const next=sort?.key!==key?{key,direction:"asc"}:
      sort.direction==="asc"?{key,direction:"desc"}:
      remote?{key,direction:"asc"}:null;
    if(remote)onSortChange(next);else setLocalSort(next);
    if(!externalPage)setPage(0);
  };
  // Los grupos admiten una clase visual por sección sin afectar a ordenación,
  // filtros, paginado ni a las tablas que no utilizan cabeceras agrupadas.
  const sectionClass=group=>group==="Stock"?"fm-section-stock":
   group==="Unidades"?"fm-section-units":"";
  const columnClass=col=>[sectionClass(col.group),col.align==="center"?"fm-table-col-center":""].filter(Boolean).join(" ");
  const hasGroups=columns.some(col=>Boolean(col.group));
  const groups=columns.reduce((all,col)=>{
   const id=col.group||null,last=all[all.length-1];
   if(last?.id===id)last.columns.push(col);
   else all.push({id,label:id,columns:[col]});
   return all;
  },[]);
  const columnOptions=col=>filterOptions?.[col.key]??
   (typeof col.options==="function"?col.options(rows):col.options||
    [...new Set((rows||[]).flatMap(r=>col.filterValues?.(r)||[col.value(r)]))]);
  const modeFor=col=>filterModeForColumn({label:col.label,
   declared:col.searchable===false?"none":col.filterMode,
   values:externalPage?[]:columnOptions(col),remote:externalPage,
   hasServerOptions:Boolean(filterOptions&&Object.hasOwn(filterOptions,col.key))});
  const csvColumns=columns.filter(col=>col.exportable!==false&&
   col.label&&col.key!=="actions"&&col.key!=="action");
  const summary=summaryRow&&filtered.length?summaryRow(filtered):null;
  const exportRows=summary?[...filtered,summary]:filtered;
  const exportCurrent=()=>{
    if(onExport)return onExport();
    downloadTableCSV(exportFileName||"farmetrica-"+label.trim().toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-"),
      csvColumns.map(c=>c.exportLabel||c.label),exportRows.map(row=>csvColumns.map(c=>
       c.exportValue?c.exportValue(row):c.value(row))));
  };
  const download=<ReportExport visualTable={visualTable} kind="table" name={label} remote={serverPagination} disabled={loading||!filtered.length||!csvColumns.length} data={()=>[csvColumns.map(c=>c.exportLabel||c.label),...exportRows.map(r=>csvColumns.map(c=>c.exportValue?c.exportValue(r):c.value(r)))]}
     colors={!externalPage&&csvColumns.some(c=>c.exportColor)?()=>exportRows.map(r=>csvColumns.slice(1).map(c=>c.exportColor?.(r))):undefined}/>;
  return <>
    {visualTable?<>{download}{heading}</>:heading?<div style={{display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:12}}>
     {heading}{download}
    </div>:download}
    {beforeTable}
    {React.useContext(ExportScope)&&!visualTable&&showExport&&<div className="fm-table-toolbar">
      <span className="fm-table-export-scope">{externalPage?
       "Exportación de las filas de esta página":filtered.length+" resultados disponibles"}</span>
      <button type="button" className="btn btn-secondary btn-sm"
       onClick={exportCurrent} disabled={loading||(!onExport&&!filtered.length)}>
       <Download size={15}/> Exportar CSV{externalPage&&!onExport?" (página actual)":""}
      </button>
    </div>}
    <LoadingFrame loading={loading&&rows.length>0} label={loadingLabel}>
    <HorizontalTableScroll className="table-scroll" label={label} scrollRef={tableScroll}>
      <table className={"data-table smart-table "+tableClass}>
        <thead>
          {hasGroups&&<tr className="fm-smart-group-row">
           {selection&&<th className="fm-selection-column" aria-hidden="true"/>}
           {groups.map((g,i)=>g.id?<th key={i} scope="colgroup"
             colSpan={g.columns.length} className={"fm-smart-group-title "+sectionClass(g.id)}>{g.label}</th>:
             g.columns.map(col=><th key={col.key} scope="col" rowSpan={2}
              aria-sort={sort?.key===col.key?(sort.direction==="asc"?"ascending":"descending"):"none"}>
              {col.sortable===false?<span className="smart-th-label">{col.label}</span>:
               <button className="smart-sort" type="button" onClick={()=>changeSort(col.key)} aria-label={"Ordenar "+col.label}>
                <span>{col.label}</span><span aria-hidden="true" className="smart-sort-arrow">{sort?.key===col.key?(sort.direction==="asc"?"▲":"▼"):"↕"}</span>
               </button>}
             </th>))}
          </tr>}
          <tr>{selection&&<th scope="col" className="fm-selection-column">
            <input type="checkbox" aria-label={"Seleccionar todas las "+label+" filtradas"}
             checked={allSelected} disabled={Boolean(selection.disabled)||!allFilteredKeys.length}
             onChange={e=>selectFiltered(e.target.checked)}/></th>}{columns.filter(col=>!hasGroups||col.group).map(col=><th key={col.key} scope="col" className={columnClass(col)} aria-sort={sort?.key===col.key?(sort.direction==="asc"?"ascending":"descending"):"none"}>
            {col.sortable===false?<span className="smart-th-label">{col.label}</span>:
              <button className="smart-sort" type="button" onClick={()=>changeSort(col.key)} aria-label={"Ordenar "+(col.group?col.group+" ":"")+col.label}>
                <span>{col.label}</span><span aria-hidden="true" className="smart-sort-arrow">{sort?.key===col.key?(sort.direction==="asc"?"▲":"▼"):"↕"}</span>
              </button>}
          </th>)}</tr>
          <tr className="smart-filter-row">{selection&&<th className="fm-selection-column">
            <span className="smart-filter-blank"/></th>}{columns.map(col=><th key={col.key} className={columnClass(col)}>
            {modeFor(col)==="none"?<span className="smart-filter-blank"/>:
              modeFor(col)==="multi"?<MultiSelectFilter label={col.label}
                options={columnOptions(col)}
                value={Array.isArray(filters[col.key])?filters[col.key]:[]}
                onChange={next=>changeFilter(col.key,next)}/>:
              <input className="smart-column-filter" type="search" value={filters[col.key]||""}
                aria-label={"Buscar en "+col.label} placeholder={"Filtrar "+col.label.toLowerCase()} title={"Buscar en "+col.label}
                onChange={e=>changeFilter(col.key,e.target.value)}/>}
           </th>)}</tr>
        </thead>
        <tbody>{loading&&!rows.length?<tr><td colSpan={columns.length+(selection?1:0)}><LoadingPanel kind="table" label={loadingLabel} rows={Math.min(activeSize,5)}/></td></tr>:slice.map(row=><React.Fragment key={rowKey(row)}><tr className={onRowClick?"click-row":undefined}
          tabIndex={onRowClick?0:undefined} aria-label={onRowClick?"Abrir registro":undefined}
          onKeyDown={onRowClick?e=>{if(e.target===e.currentTarget&&(e.key==="Enter"||e.key===" ")){e.preventDefault();onRowClick(row);}}:undefined}
          onClick={onRowClick?()=>onRowClick(row):undefined}>
          {selection&&<td className="fm-selection-column">
            <input type="checkbox" aria-label={"Seleccionar "+(row.name||String(rowKey(row)))}
             checked={selected.has(String(rowKey(row)))} disabled={Boolean(selection.disabled)}
             onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
             onChange={e=>{e.stopPropagation();toggleSelection(String(rowKey(row)))}}/>
           </td>}
          {columns.map(col=><td key={col.key} className={[columnClass(col),col.cellClassName?.(row)].filter(Boolean).join(" ")}>{col.render?col.render(row):String(col.value(row)??"—")}</td>)}
        </tr>
        {renderExpandedRow&&expandedRowKeys.includes(String(rowKey(row)))&&<tr className="fm-expanded-row">
         <td colSpan={columns.length+(selection?1:0)}>{renderExpandedRow(row)}</td>
        </tr>}
       </React.Fragment>)}</tbody>
        {summary&&<tfoot><tr>
          {selection&&<td/>}
          {columns.map(col=><td key={col.key} className={columnClass(col)}>{col.render?col.render(summary):String(col.value(summary)??"—")}</td>)}
        </tr></tfoot>}
      </table>
      {!filtered.length&&!loading&&<div className="empty-state"><strong>{emptyText}</strong>{!remotelyFiltered&&rows?.length>0&&<p>Prueba a borrar algún filtro de columna.</p>}</div>}
    </HorizontalTableScroll>
    <p className="table-scroll-hint" aria-hidden="true">Desliza la tabla horizontalmente para ver más columnas →</p>
    {!initialLoading&&<ListPagination total={externalPage?serverPagination.total:filtered.length} page={safePage} pageSize={activeSize} onPageChange={goToPage}
      onPageSizeChange={changePageSize} label={label} loading={loading} pageSizes={pageSizes}/>}
    </LoadingFrame>
  </>;
}
