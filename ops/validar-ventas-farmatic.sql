-- SQL Server. Ejecutar en cada origen. El límite superior es exclusivo.
DECLARE @desde date='20260101', @hasta date='20260201';
SELECT Empresa,IdVenta,IdNLinea,ID_UN,TipoLinea,TipoAportacion,
 CONVERT(decimal(20,6),Cantidad) uds,CONVERT(decimal(20,6),Pvp) precio,
 CONVERT(decimal(20,6),ImporteBruto) bruto,CONVERT(decimal(20,6),ImporteNeto) neto,
 COALESCE(CONVERT(decimal(20,6),DescuentoLinea),0) dl,
 COALESCE(CONVERT(decimal(20,6),DescuentoOpera),0) dop
INTO #lineas FROM dbo.vLineaVenta WHERE FechaHora>=@desde AND FechaHora<@hasta;

-- La primera agrupación es el control del mes. La segunda distingue devoluciones,
-- líneas especiales y aportaciones. No atribuir la diferencia a un financiador sin contrastarla.
SELECT ID_UN,GROUPING(TipoLinea) total,TipoLinea,TipoAportacion,
 SIGN(uds) signo,COUNT_BIG(*) lineas,SUM(uds) unidades,SUM(bruto) bruto,SUM(neto) neto,
 SUM(dl) dto_linea,SUM(dop) dto_operacion,SUM(dl+dop) descuentos,
 SUM(uds*precio) pvp_sin,SUM(uds*precio-dl-dop) pvp_con,
 SUM(uds*precio-bruto) diferencia_bruto,
 SUM(CASE WHEN precio IS NULL OR bruto IS NULL OR neto IS NULL OR uds IS NULL THEN 1 ELSE 0 END) faltantes,
 SUM(CASE WHEN uds<0 AND dl+dop>0 THEN 1 ELSE 0 END) revisar_signo
FROM #lineas GROUP BY GROUPING SETS ((ID_UN),(ID_UN,TipoLinea,TipoAportacion,SIGN(uds)))
ORDER BY ID_UN,total DESC;

-- Ambas consultas deben quedar vacías. Revisar si DescuentoOpera se repite por ticket.
SELECT Empresa,IdVenta,IdNLinea,COUNT_BIG(*) repeticiones FROM #lineas
GROUP BY Empresa,IdVenta,IdNLinea HAVING COUNT_BIG(*)<>1 OR IdNLinea IS NULL;
WITH tickets AS (
 SELECT Empresa,IdVenta,SUM(dop) descuento,SUM(bruto-neto-dl) diferencia,COUNT_BIG(*) lineas
 FROM #lineas GROUP BY Empresa,IdVenta
)
SELECT t.*,v.DescuentoOpera cabecera FROM tickets t LEFT JOIN dbo.Venta v
 ON v.Empresa=t.Empresa AND v.IdVenta=t.IdVenta
WHERE v.IdVenta IS NULL OR ABS(t.descuento-COALESCE(v.DescuentoOpera,0))>=0.005
 OR ABS(t.descuento-t.diferencia)>=0.005 OR v.FechaHora<@desde OR v.FechaHora>=@hasta;
-- Comparar también contra la consulta documental anterior por clave de línea.
SELECT v.Empresa,l.IdVenta,l.IdNLinea FROM dbo.Venta v JOIN dbo.LineaVenta l ON l.IdVenta=v.IdVenta
WHERE v.FechaHora>=@desde AND v.FechaHora<@hasta
EXCEPT SELECT Empresa,IdVenta,IdNLinea FROM #lineas;
DROP TABLE #lineas;
