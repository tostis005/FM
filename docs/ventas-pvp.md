# Importes de venta y Sell Out

## Decisión y alcance

La columna `importe` de `fm_ventas_analitica` procedía de `importe_neto`. Sell Out usaba además el valor absoluto del neto más descuento de línea como primera aproximación al PVP. Esta operación no recupera la diferencia entre el bruto registrado y el precio público. En ABA, enero de 2026, esa diferencia asciende a 113.419,31 € según los datos facilitados. La causa de financiación y la medida original de Power BI siguen sin verificar.

| Indicador | Cálculo por línea | Uso |
|---|---|---|
| PVP sin descuento | Cantidad × PVP histórico de la línea | Sell Out inicial, campo gross |
| Descuentos | DescuentoLinea + DescuentoOpera de la línea | Reconciliación, sin volver a restar la cabecera |
| PVP con descuento | PVP sin descuento − descuentos | Ventas, campo importe de la vista y net de Sell Out |
| Neto Farmatic | ImporteNeto | Campo interno farmatic, rentabilidad y comprobantes |
| Bruto Farmatic | ImporteBruto | Control del origen, independiente del PVP |

Los importes se agregan en decimal antes de redondear. Se respetan las cantidades y descuentos firmados. Cuando el ERP indica expresamente devolución se normaliza el signo con −abs para evitar una segunda inversión. Los descuentos nulos se consideran cero. Una cantidad negativa con descuento positivo requiere revisar el signo en origen. No se infiere el descuento de la diferencia entre PVP y neto. Las líneas sin artículo aportan su importe al total, aunque no sean unidades de producto para el dashboard. Sell Out conserva las cantidades de origen. Las anulaciones y los traspasos excluidos pueden explicar diferencias respecto de una extracción sin filtros.

## Dependencias revisadas

- Las funciones de 080 calculan ambos PVP y el descuento. El disparador mantiene los importes por línea al escribir. La vista instalada en 080 y activada por 081 y las consultas rápidas usan las mismas funciones si aún no hay precálculo. Las migraciones 018 y 021 respetan la activación en reaplicaciones. Las vistas de demo enlazadas directamente al origen se amplían con las columnas nuevas.
- La vista alimenta resumen, actividad y detalle, evolución, familias, vendedores, productos, tickets, laboratorios, genéricos, ahorro, informes del portal, asistente y enlaces compartidos. Las consultas directas del dashboard, mapa de calor y preparación de objetivos de promociones utilizan salesAmounts.js. Los cálculos de evolución, crecimiento y ticket medio conservan sus períodos y divisores. No se convierten retrospectivamente objetivos monetarios sin conocer su base.
- Sell Out muestra siempre tres tablas en orden fijo (unidades, PVP con descuento y PVP sin descuento) con sus referencias y exportaciones independientes. Los indicadores cambian los gráficos y productos sin modificar las tablas ni repetir consultas. El neto Farmatic se conserva en la API para controles. Los ingresos del informe de rentabilidad y las bases de los márgenes estimados conservan el neto Farmatic y los costes previos. No se ha acreditado la comparabilidad fiscal entre PVP y PMC, PUC o coste histórico.
- El detalle original de promociones, simulaciones basadas en el comprobante, devoluciones documentales y traspasos conservan su base de origen. Compras, abonos, cobros, tarifas, stock y preparador basado en unidades o coste conservan sus criterios. La tabla heredada de ventas no se reescribe.

## Activación controlada

El primer arranque aplica 080 de forma transaccional si falta. Inicio y Sell Out usan retailSales.js sin esperar a la migración global 081. Los demás informes generales conservan el criterio anterior hasta esa activación.

En el histórico sin desglose de operación, el descuento de cabecera en importe se resta una sola vez por farmacia, sistema y documento. Se descuenta primero la parte ya informada por línea. El resto se asigna entre las líneas antiguas en proporción al valor absoluto del PVP tras descuento de línea. Las diferencias entre acumulados redondeados a seis decimales conservan el total del ticket. Si todas las bases son cero, la primera línea pendiente por identificador recoge el ajuste. Este reparto es una estimación para los filtros por artículo, marca y laboratorio. Las devoluciones conservan el signo del descuento de cabecera. Si falta un precio o no se conoce el tipo de descuento, se indica que el importe está incompleto.

La migración aditiva 082 crea una caché diaria independiente para Inicio. Se precargan seis meses, se reutilizan los días cerrados durante 24 horas y se recalcula el día en curso. Actualizar fuerza una lectura de ventas en origen. Los cierres de compras se reutilizan por mes o día. Sell Out genera una caché v3 independiente de la antigua. No se modifican los tickets ni los cierres anteriores. Tras una recarga masiva, invalidar también farmetrica.inicio_pvp_diario para los clientes afectados.

Probar primero en una copia aislada con respaldo restaurable, PostgreSQL 14 o posterior y las migraciones documentales, de traspasos y de cierres hasta 062 instaladas. Reservar espacio para la recarga, WAL y los cierres archivados.

1. Ejecutar [el control de Farmatic](../ops/validar-ventas-farmatic.sql) en cada origen SQL Server. Comprobar que vLineaVenta incluye Empresa, TipoLinea y los importes definidos. Comparar claves con LineaVenta en ambos sentidos y verificar descuentos reales, devoluciones y líneas especiales. Verificar en Power BI la expresión DAX y los filtros del visual. No activar con duplicados, faltantes, diferencias sin explicar o descuentos globales repetidos. Desglosar por TipoAportacion y cotejar con liquidaciones para atribuir financiación.
2. Comprobar la instalación de 080 o aplicarla antes de desplegar. Actualizar todos los escritores de ventas completas. Las plantillas estándar pasan de LineaVenta a vLineaVenta con Empresa e IdVenta. Los SELECT personalizados se conservan y deben suministrar importe_bruto y descuento_operacion por línea. Hacer reconciliación completa para todas las farmacias y almacenes, incluida la historia anterior a la ventana incremental. El escritor usa la clave farmacia, sistema, documento y línea. No borra líneas ausentes del origen. Investigar cualquier clave antigua sobrante antes de continuar.
3. Ejecutar la primera consulta del [control PostgreSQL](../ops/validar-ventas-pvp.sql) para cada esquema. Contrastar totales mensuales con SQL Server. El bruto debe estar completo para Farmatic. Revisar las diferencias por redondeo, anulaciones y traspasos. Validar los importes de referencia antes de cambiar la lectura.
4. En una ventana de mantenimiento, parar API y sincronizadores, tomar respaldo y aplicar 081 en una transacción. La migración comprueba importes y descuentos por documento, archiva los cierres anteriores en fm_cierres_antes_pvp y retira únicamente las filas derivadas que necesitan regeneración. Bajo bloqueo exclusivo desactiva temporalmente el disparador de inmutabilidad de cada cierre y lo reactiva en la misma transacción. Conserva compras y movimientos originales. No reutilizar ese nombre de esquema para otros fines.
5. Ejecutar la regeneración con el código de la rama y DATABASE_URL del entorno. Recorre desde el primer ejercicio de cada cliente activo, con meses y días cerrados, panorama, años completos, ABCD configurado y caché Sell Out v2 de 24 meses. Los tramos fuera de esa ventana se leen directamente. Cierres ya creados se omiten al reanudar. Revisar errores y comparar otra vez ambas consultas de control antes de abrir el servicio. Los clientes inactivos requieren regeneración al reactivarse.
6. Desplegar API y web juntas, reanudar los escritores actualizados y comprobar filtros, caché fría y caliente, exportaciones y tiempos reales. No mantener versiones antiguas escribiendo cierres. Ante discrepancias, mantener el servicio detenido, restaurar el respaldo previo a 081 y la versión anterior de la aplicación. Una vez reanudadas las escrituras, conciliar los movimientos posteriores antes de cualquier restauración.

Desde la raíz, ejecutar cada comando en su fase correspondiente. Son pasos independientes.

```sh
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -1 -f api/src/migrations/080_ventas_origen.sql
```

Tras reconciliar y validar el histórico, con el servicio detenido,

```sh
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -1 -f api/src/migrations/081_ventas_pvp.sql
node api/src/rebuildSalesPvp.mjs
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f ops/validar-ventas-pvp.sql
```

## Controles de aceptación

ABA del 1 de enero de 2026 al 1 de febrero exclusivo, sin otros filtros. Se esperan 25.067 claves, 25.056 unidades, 236.524,59 € brutos, 231.079,01 € netos, 5.445,58 € de descuentos, 349.943,90 € en Sell Out inicial y 344.498,32 € en dashboard. La fila ABA debe existir y coincide_aba debe ser verdadero. Exigir diferencia cero en cierres y panorama para cada farmacia y mes cerrado. Comprobar también los períodos comparados con devolución, descuento de operación no nulo y varias líneas por ticket.

La prueba automatizada requiere PVP_TEST_DB_URL apuntando a una base PostgreSQL vacía y desechable. Ejecutar `node --test api/src/ventasPvp.integration.test.js`. Usa datos simulados de dos farmacias, comprueba que un descuento duplicado bloquea la activación, verifica la protección de cierres y contrasta el informe en vivo y en caché. No sustituye la conciliación del entorno real.

## Archivos de la revisión

- `api/src/aiSemanticQuery.js`
- `api/src/aiShareContract.js`
- `api/src/backfillDashboardConsolidations.mjs`
- `api/src/checkGenericSalesProduction.mjs`
- `api/src/dashboardConsolidations.js`
- `api/src/dashboardConsolidations.test.js`
- `api/src/documentScreens.js`
- `api/src/genericosReales.js`
- `api/src/migrations/016_modelo_documental.sql`
- `api/src/migrations/018_lectura_documental.sql`
- `api/src/migrations/019_lineas_sin_articulo.sql`
- `api/src/migrations/021_traspasos_salientes.sql`
- `api/src/migrations/080_ventas_origen.sql`
- `api/src/migrations/081_ventas_pvp.sql`
- `api/src/promocionesObjetivos.js`
- `api/src/realReports.js`
- `api/src/realReports.test.js`
- `api/src/rebuildSalesPvp.mjs`
- `api/src/rentabilidadAnalisis.js`
- `api/src/salesAmounts.js`
- `api/src/salesDetail.js`
- `api/src/salesLaboratories.js`
- `api/src/salesOverview.js`
- `api/src/salesSummary.js`
- `api/src/salesTotals.js`
- `api/src/server.js`
- `api/src/tenant.js`
- `api/src/ventasPvp.integration.test.js`
- `integrations/farmetrica-sync/src/FarmetricaSync/Core/Models.cs`
- `integrations/farmetrica-sync/src/FarmetricaSync/Core/SqlTemplates.cs`
- `integrations/farmetrica-sync/src/FarmetricaSync/Data/JoinedDocumentWriter.cs`
- `integrations/farmetrica-sync/tests/JoinedDocumentPgRegression/Program.cs`
- `integrations/farmetrica-sync/tests/SqlTemplateRegression/Program.cs`
- `ops/validar-ventas-farmatic.sql`
- `ops/validar-ventas-pvp.sql`
- `web/src/Genericos.jsx`
- `web/src/GenericosComparador.jsx`
- `web/src/ModuloDemo.jsx`
- `web/src/OperativaPreview.jsx`
- `web/src/PantallasReales.jsx`
- `web/src/SalesLaboratoryWorkspace.jsx`
- `web/src/SavingsAnalysis.jsx`
- `web/src/SellOut.jsx`
- `web/src/businessAnalytics.js`
- `web/src/businessDemoData.js`
- `web/src/main.jsx`
- `web/src/reportFiles.js`
- `web/src/sellOutPeriods.js`
- `web/src/sellOutPeriods.test.js`
