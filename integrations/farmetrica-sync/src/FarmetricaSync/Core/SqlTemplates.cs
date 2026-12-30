namespace FarmetricaSync.Core;

public sealed record SourceQueryTemplate(string SystemType, string Entity, string Title, string Sql, string FullSql,
    string PreferredMode = "incremental", string Note = "",
    int SuggestedReplayMinutes = 180, int SuggestedEveryMinutes = 60);
public static class SqlTemplates
{
    // No sumar descuentos de naturaleza desconocida (importe frente a porcentaje).
    private const string SalesSelect = """
SELECT
    CONCAT(CONVERT(varchar(50), v.Empresa), '|',
           CONVERT(varchar(50), v.IdVenta), '|',
           CONVERT(varchar(50), v.IdNLinea)) AS origen_id,
    v.FechaHora AS fecha,
    CONVERT(varchar(100), v.Codigo) AS articulo_id,
    CAST(v.Cantidad AS decimal(18,4)) AS unidades,
    CAST(v.Pvp AS decimal(18,4)) AS precio_unitario,
    CAST(v.ImporteNeto AS decimal(18,4)) AS importe,
    CONVERT(varchar(100), v.NumeroDoc) AS numero_ticket,
    CAST(v.DescuentoLinea AS decimal(18,4)) AS descuento_linea,
    CAST(v.DescuentoOpera AS decimal(18,4)) AS descuento_operacion
FROM {{TABLE:dbo.vLineaVenta}} AS v
""";
    // Reparación estricta de la plantilla v0.7: FROM ... AS vWHERE v.FechaHora.
    // No modificar SQL personalizado que no contenga exactamente ese patrón.
    public static string RepairFarmaticSalesIncremental(string sql) =>
        System.Text.RegularExpressions.Regex.Replace(sql,
            @"\bAS\s+vWHERE(?=\s+v\.FechaHora\s*>=\s*@desde\b)",
            "AS v\nWHERE", System.Text.RegularExpressions.RegexOptions.IgnoreCase);

    // Contrato único vRecep para las cinco farmacias: solo columnas compartidas.
    // No usar Descuento2: no está presente en todas las instalaciones Farmatic.
    // Cabeceras únicamente: no inventar importes, unidades o artículos por línea.
    private const string ReceptionHeaders = """
SELECT
    CONVERT(varchar(100), r.IdRecepcion) AS origen_id,
    TRY_CONVERT(datetime2, r.Fecha) AS fecha,
    CAST(NULL AS varchar(100)) AS articulo_id,
    CONVERT(varchar(100), r.XProv_IdProveedor) AS proveedor_id,
    CAST(NULL AS decimal(18,4)) AS unidades,
    CAST(NULL AS decimal(18,4)) AS coste_unitario,
    CAST(NULL AS decimal(18,4)) AS importe,
    CONVERT(varchar(60), r.Hora) AS hora_recepcion,
    TRY_CONVERT(datetime2, r.Hora) AS fecha_hora_recepcion,
    CONVERT(varchar(100), r.NPedido) AS numero_pedido,
    CONVERT(varchar(100), r.IdAlbaran) AS albaran_id,
    CONVERT(varchar(100), r.XCPro_IdCondicion) AS condicion_id,
    CONVERT(varchar(100), r.XVend_IdVendedor) AS vendedor_id,
    TRY_CONVERT(bit, r.Actualizado) AS recepcion_actualizada,
    TRY_CONVERT(bit, r.Demorada) AS recepcion_demorada,
    CONVERT(nvarchar(255), r.FIS_NOMBRE) AS proveedor_nombre,
    CONVERT(nvarchar(2000), r.Descripcion) AS descripcion
FROM {{TABLE:dbo.vRecep}} AS r
""";

    // Fecha es la fecha comercial, no necesariamente FechaAlta. El intervalo por
    // días completos y la relectura no garantizan altas retroactivas: reconciliar.
    private static string ReceptionIncremental => ReceptionHeaders.TrimEnd() +
        "\nWHERE r.Fecha >= CONVERT(date, @desde) AND r.Fecha < CONVERT(date, @hasta)";

    // Las consultas guardadas pueden utilizar el antiguo SELECT con Descuento2.
    // No cambiar automáticamente consultas personalizadas; solo al pulsar "Actualizar
    // desde esquema" se reemplazan ambos SELECT de forma deliberada.
    public static string NormalizeForMode(string systemType, string entity, string mode, string sql) =>
        systemType.Equals("farmatic", StringComparison.OrdinalIgnoreCase) &&
        entity.Equals("compras", StringComparison.OrdinalIgnoreCase) &&
        mode.Equals("incremental", StringComparison.OrdinalIgnoreCase) &&
        sql.Trim().Equals(ReceptionHeaders.Trim(), StringComparison.Ordinal)
            ? ReceptionIncremental : sql;

    public static void ValidateKnownSourceColumns(string systemType, string entity, string mode, string sql)
    {
        if (!systemType.Equals("farmatic", StringComparison.OrdinalIgnoreCase) ||
            !entity.Equals("compras", StringComparison.OrdinalIgnoreCase)) return;
        if (System.Text.RegularExpressions.Regex.IsMatch(sql, @"\bFechaHora\b",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase))
            throw new ArgumentException("Farmatic dbo.vRecep no tiene FechaHora. Usa Fecha y Hora separados o actualiza desde esquema.");
        if (System.Text.RegularExpressions.Regex.IsMatch(sql, @"\bDescuento2\b",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase))
            throw new ArgumentException("Descuento2 no es común a las cinco farmacias. Pulsa 'Actualizar desde esquema' para utilizar el SELECT unificado de recepciones.");
    }

    // IdArticu es un ID interno. NO presumimos que sea CN ni código de barras.
    // Ni EAN ni CN aparecen como columnas en el SELECT del origen facilitado.
    private const string ArticlesSnapshot = """
SELECT
    CONVERT(varchar(100), a.IdArticu) AS origen_id,
    CONVERT(nvarchar(500), a.Descripcion) AS nombre,
    CAST(NULL AS varchar(30)) AS codigo_nacional,
    CAST(NULL AS varchar(30)) AS ean,
    CONVERT(varchar(100), a.XFam_IdFamilia) AS familia,
    CONVERT(nvarchar(255), a.Laboratorio) AS laboratorio,
    TRY_CONVERT(decimal(18,4), a.Pvp) AS pvp,
    CONVERT(nvarchar(500), a.Presentacion) AS presentacion,
    CONVERT(varchar(100), a.Situacion) AS situacion,
    TRY_CONVERT(decimal(18,4), a.Puc) AS puc,
    TRY_CONVERT(decimal(18,4), a.Pmc) AS pmc,
    CONVERT(varchar(100), a.ProveedorHabitual) AS proveedor_habitual_id,
    TRY_CONVERT(datetime2, a.FechaUltimaEntrada) AS fecha_ultima_entrada,
    TRY_CONVERT(datetime2, a.FechaUltimaSalida) AS fecha_ultima_salida,
    CAST(NULL AS varchar(50)) AS segmento_comercial,
    CAST(NULL AS varchar(100)) AS subcategoria,
    CAST(NULL AS varchar(40)) AS clasificacion_origen,
    CAST(NULL AS decimal(18,4)) AS clasificacion_confianza,
    CAST(NULL AS varchar(12)) AS cn_normalizado,
    TRY_CONVERT(decimal(18,4), a.StockActual) AS stock_actual,
    TRY_CONVERT(decimal(18,4), a.StockMinimo) AS stock_minimo,
    TRY_CONVERT(decimal(18,4), a.StockMaximo) AS stock_maximo,
    TRY_CONVERT(decimal(18,4), a.LoteOptimo) AS lote_optimo
FROM {{TABLE:dbo.Articu}} AS a
""";

    // Si el origen de artículos usa exactamente la plantilla estándar antigua,
    // ampliar el SELECT sin eliminar el trabajo ni su estado. Consultas SQL personalizadas
    // permanecen intactas y tienen acción explícita "Actualizar desde esquema".
    public static string UpgradeStandardArticleSql(string sql)
    {
        // Actualizar solo plantillas que reconozcamos como antiguas. Las
        // consultas manuales nunca se sobrescriben automáticamente.
        const string classification = """
    CAST(NULL AS varchar(50)) AS segmento_comercial,
    CAST(NULL AS varchar(100)) AS subcategoria,
    CAST(NULL AS varchar(40)) AS clasificacion_origen,
    CAST(NULL AS decimal(18,4)) AS clasificacion_confianza,
    CAST(NULL AS varchar(12)) AS cn_normalizado,
""";
        var previous = ArticlesSnapshot.Replace(classification + "\n", "");
        var previousWithoutStock = previous.Replace(
            "    TRY_CONVERT(datetime2, a.FechaUltimaSalida) AS fecha_ultima_salida,\n" +
            "    TRY_CONVERT(decimal(18,4), a.StockActual) AS stock_actual,\n" +
            "    TRY_CONVERT(decimal(18,4), a.StockMinimo) AS stock_minimo,\n" +
            "    TRY_CONVERT(decimal(18,4), a.StockMaximo) AS stock_maximo,\n" +
            "    TRY_CONVERT(decimal(18,4), a.LoteOptimo) AS lote_optimo",
            "    TRY_CONVERT(datetime2, a.FechaUltimaSalida) AS fecha_ultima_salida");
        return sql.Trim().Equals(previous.Trim(), StringComparison.Ordinal) ||
               sql.Trim().Equals(previousWithoutStock.Trim(), StringComparison.Ordinal)
            ? ArticlesSnapshot.TrimEnd() : sql;
    }

    // Nunca extraer cuentas bancarias ni información personal que no sea necesaria
    // para el maestro comercial. FIS_* son datos fiscales/profesionales.
    private const string SuppliersSnapshot = """
SELECT
    CONVERT(varchar(100), p.IDPROVEEDOR) AS origen_id,
    CONVERT(nvarchar(255), p.FIS_NOMBRE) AS nombre,
    CONVERT(varchar(100), p.FIS_NIF) AS nif,
    CONVERT(varchar(100), p.FIS_TELEFONO) AS telefono,
    CAST(NULL AS varchar(255)) AS email,
    CONVERT(nvarchar(500), p.FIS_DIRECCION) AS direccion,
    CONVERT(varchar(30), p.FIS_CODPOSTAL) AS codigo_postal,
    CONVERT(nvarchar(255), p.FIS_POBLACION) AS poblacion,
    CONVERT(nvarchar(255), p.FIS_PROVINCIA) AS provincia,
    CONVERT(nvarchar(500), p.Web) AS web,
    TRY_CONVERT(decimal(18,4), p.DESCUENTO) AS descuento
FROM {{TABLE:dbo.vProveedor}} AS p
""";

    // Una sola fila por IdFamilia, de existir unicidad en Familia/FamiliaAux.
    // LEFT JOIN mantiene familias sin correspondencia o superfamilia asignada.
    // Toda la clasificación es local a cada farmacia y se relaciona por
    // articulos.familia = familias.origen_id + farmacia_codigo.
    // Conservar las categorías de origen, sin suponer el significado de Entorno,
    // Tipo, Valor ni los ocho niveles. Los atributos de tipo no confirmado son texto.
    private const string CategoriesSnapshot = """
SELECT
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(100), c.IdCategoria))), '') AS origen_id,
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(100), c.IdCatPadre))), '') AS categoria_padre_id,
    CONVERT(nvarchar(max), c.Activa) AS activa,
    LTRIM(RTRIM(CONVERT(nvarchar(max), c.Descripcion))) AS nombre,
    LTRIM(RTRIM(CONVERT(nvarchar(max), c.DescAbrev))) AS nombre_abreviado,
    CONVERT(nvarchar(max), c.Entorno) AS entorno,
    CONVERT(nvarchar(max), c.Tipo) AS tipo,
    CONVERT(nvarchar(100), c.Fecha, 126) AS fecha,
    CONVERT(nvarchar(max), c.Nivel) AS nivel,
    CONVERT(nvarchar(max), c.EsHoja) AS es_hoja,
    CONVERT(nvarchar(max), c.Valoracion) AS valoracion,
    CONVERT(nvarchar(max), c.Observa1) AS observa1,
    CONVERT(nvarchar(max), c.Observa2) AS observa2,
    CONVERT(nvarchar(max), c.Opciones) AS opciones
FROM {{TABLE:dbo.Categoria}} AS c
""";

    // Clave candidata (IdArticuCat, IdCategoria, IdLinea), codificada con longitudes
    // para evitar colisiones de separadores. Si se repite, bloquear el snapshot.
    private const string ArticleCategoriesSnapshot = """
SELECT
    CASE WHEN k.articulo_id IS NULL OR k.categoria_id IS NULL THEN NULL
         ELSE CONCAT(LEN(k.articulo_id), ':', k.articulo_id,
                     LEN(k.categoria_id), ':', k.categoria_id,
                     CASE WHEN k.linea_id IS NULL THEN '-' ELSE CONCAT(LEN(k.linea_id), ':', k.linea_id) END) END AS origen_id,
    k.articulo_id AS articulo_id,
    k.categoria_id AS categoria_id,
    k.linea_id AS linea_id,
    CONVERT(nvarchar(max), ac.Valor) AS valor,
    CONVERT(nvarchar(max), ac.Nivel1) AS nivel_1,
    CONVERT(nvarchar(max), ac.Nivel2) AS nivel_2,
    CONVERT(nvarchar(max), ac.Nivel3) AS nivel_3,
    CONVERT(nvarchar(max), ac.Nivel4) AS nivel_4,
    CONVERT(nvarchar(max), ac.Nivel5) AS nivel_5,
    CONVERT(nvarchar(max), ac.Nivel6) AS nivel_6,
    CONVERT(nvarchar(max), ac.Nivel7) AS nivel_7,
    CONVERT(nvarchar(max), ac.Nivel8) AS nivel_8,
    CONVERT(nvarchar(max), ac.Observa) AS observa,
    CONVERT(nvarchar(max), ac.Opciones) AS opciones
FROM {{TABLE:dbo.ArticuCat}} AS ac
CROSS APPLY (VALUES (
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(100), ac.IdArticuCat))), ''),
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(100), ac.IdCategoria))), ''),
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(100), ac.IdLinea))), '')
)) AS k(articulo_id, categoria_id, linea_id)
""";

    private const string FamiliesSnapshot = """
SELECT
    CONVERT(varchar(100), f.IdFamilia) AS origen_id,
    LTRIM(RTRIM(CONVERT(nvarchar(500), f.Descripcion))) AS nombre,
    CONVERT(varchar(100), fa.IdSuperFamilia) AS superfamilia_id,
    LTRIM(RTRIM(CONVERT(nvarchar(500), sf.Descripcion))) AS superfamilia_nombre,
    TRY_CONVERT(decimal(18,4), f.Coef1) AS coeficiente_1,
    TRY_CONVERT(decimal(18,4), f.Coef2) AS coeficiente_2,
    TRY_CONVERT(decimal(18,4), f.FactorDtoCredito) AS factor_descuento_credito,
    TRY_CONVERT(decimal(18,4), f.desviacion) AS desviacion,
    CONVERT(varchar(100), f.XGrup_IdGrupoIva) AS grupo_iva_id,
    TRY_CONVERT(bit, f.DeducibleHacienda) AS deducible_hacienda,
    CONVERT(varchar(100), f.GRUPOFORMU) AS grupo_formulacion,
    CONVERT(varchar(100), f.Empresa) AS empresa,
    CONVERT(nvarchar(1000), f.InfoEspecial) AS informacion_especial
FROM {{TABLE:dbo.Familia}} AS f
LEFT JOIN {{TABLE:dbo.FamiliaAux}} AS fa
    ON fa.IdFamilia = f.IdFamilia
LEFT JOIN {{TABLE:dbo.SuperFamilia}} AS sf
    ON sf.IdSuperFamilia = fa.IdSuperFamilia
""";


    // Fuentes confirmadas por esquema SSMS: dbo.Venta y dbo.LineaVenta.
    // Código interno, cantidades y descuentos firmados se conservan sin inferir CN.
    private const string SalesDocuments = """
SELECT
    CONCAT(CONVERT(varchar(50), v.Empresa), '|', CONVERT(varchar(100), v.IdVenta), '|',
           CASE WHEN l.IdNLinea IS NULL THEN 'H' ELSE 'L' END, '|',
           COALESCE(CONVERT(varchar(100), l.IdNLinea), '0')) AS origen_id,
    CONCAT(CONVERT(varchar(50), v.Empresa), '|', CONVERT(varchar(100), v.IdVenta)) AS documento_id,
    CONVERT(varchar(100), l.IdNLinea) AS linea_id,
    TRY_CONVERT(datetime2, v.FechaHora) AS fecha,
    CONVERT(varchar(100), v.NumeroDoc) AS numero_documento,
    CONVERT(varchar(100), v.XClie_IdCliente) AS tercero_id,
    CONVERT(varchar(100), v.XVend_IdVendedor) AS empleado_id,
    CONCAT('tipo_venta:', COALESCE(CONVERT(varchar(30), v.TipoVenta), 'desconocido')) AS estado,
    TRY_CONVERT(decimal(20,6), v.TotalVenta) AS total_documento,
    TRY_CONVERT(decimal(20,6), v.DescuentoOpera) AS descuento_global,
    CAST('importe' AS varchar(20)) AS descuento_global_tipo,
    TRY_CONVERT(decimal(20,6), v.TotalCuota) AS impuestos_documento,
    CAST(NULL AS datetime2) AS modificado_origen,
    NULLIF(LTRIM(RTRIM(CONVERT(varchar(100), l.Codigo))), '') AS articulo_id,
    CONVERT(varchar(100), l.TipoLinea) AS tipo_linea_origen,
    TRY_CONVERT(decimal(20,6), l.Cantidad) AS unidades,
    TRY_CONVERT(decimal(20,6), l.PVP) AS precio_unitario,
    TRY_CONVERT(decimal(20,6), l.DescuentoLinea) AS descuento_linea,
    CAST('importe' AS varchar(20)) AS descuento_linea_tipo,
    TRY_CONVERT(decimal(20,6), l.ImporteNeto) AS importe_neto,
    TRY_CONVERT(decimal(20,6), l.ImporteBruto) AS importe_bruto,
    TRY_CONVERT(decimal(20,6), l.DescuentoOpera) AS descuento_operacion,
    CAST(NULL AS decimal(20,6)) AS impuesto_linea,
    CAST(NULL AS decimal(20,6)) AS coste_historico,
    CAST(NULL AS decimal(20,6)) AS bonificacion_unidades,
    CAST(NULL AS varchar(100)) AS numero_pedido,
    CAST(NULL AS bit) AS eliminado_logicamente,
    CAST(NULL AS bit) AS linea_eliminada
FROM {{TABLE:dbo.Venta}} AS v
LEFT JOIN {{TABLE:dbo.vLineaVenta}} AS l ON l.IdVenta = v.IdVenta AND l.Empresa = v.Empresa
""";


    // Actualizar SOLAMENTE la plantilla anterior exacta, incluida su versión incremental.
    // No sustituir SELECT personalizados al actualizar FarmetricaSync.
    public static string UpgradeStandardSalesDocumentsSql(string sql)
    {
        var currentFull = SalesDocuments.TrimEnd();
        var currentIncremental = currentFull +
            "\nWHERE v.FechaHora >= @desde AND v.FechaHora < @hasta";
        var previous = currentFull.ReplaceLineEndings("\n").Replace(
            "    TRY_CONVERT(decimal(20,6), l.ImporteBruto) AS importe_bruto,\n" +
            "    TRY_CONVERT(decimal(20,6), l.DescuentoOpera) AS descuento_operacion,\n", "")
            .Replace("dbo.vLineaVenta", "dbo.LineaVenta").Replace(" AND l.Empresa = v.Empresa", "");
        static string WithoutLineType(string text) => text.Replace(
            "NULLIF(LTRIM(RTRIM(CONVERT(varchar(100), l.Codigo))), '') AS articulo_id,\n" +
            "    CONVERT(varchar(100), l.TipoLinea) AS tipo_linea_origen,",
            "CONVERT(varchar(100), l.Codigo) AS articulo_id,");
        var input = sql.Trim().ReplaceLineEndings("\n");
        foreach (var template in new[] { previous, WithoutLineType(previous), WithoutLineType(currentFull) })
        {
            var full = template.ReplaceLineEndings("\n");
            if (input == full) return currentFull;
            if (input == full + "\nWHERE v.FechaHora >= @desde AND v.FechaHora < @hasta")
                return currentIncremental;
        }
        return sql;
    }

    // dbo.Recep contiene cabeceras; dbo.LINEARECEP tiene el coste de compra
    // y bonificaciones. No atribuir semántica monetaria a Descuento1..4/DtoManual
    // sin validarla, ni repartir importes de cabecera ausentes.
    private const string ReceiptDocuments = """
SELECT
    CONCAT(CONVERT(varchar(100), r.IdRecepcion), '|',
           CASE WHEN l.IdNLinea IS NULL THEN 'H' ELSE 'L' END, '|',
           COALESCE(CONVERT(varchar(100), l.IdNLinea), '0')) AS origen_id,
    CONVERT(varchar(100), r.IdRecepcion) AS documento_id,
    CONVERT(varchar(100), l.IdNLinea) AS linea_id,
    COALESCE(TRY_CONVERT(datetime2, r.Hora), TRY_CONVERT(datetime2, r.Fecha)) AS fecha,
    CAST(NULL AS varchar(100)) AS numero_documento,
    LTRIM(RTRIM(CONVERT(varchar(100), r.XProv_IdProveedor))) AS tercero_id,
    CONVERT(varchar(100), r.XVend_IdVendedor) AS empleado_id,
    CAST('desconocido' AS varchar(30)) AS estado,
    CAST(NULL AS decimal(20,6)) AS total_documento,
    CAST(NULL AS decimal(20,6)) AS descuento_global,
    CAST(NULL AS varchar(20)) AS descuento_global_tipo,
    CAST(NULL AS decimal(20,6)) AS impuestos_documento,
    CAST(NULL AS datetime2) AS modificado_origen,
    CONVERT(varchar(100), l.XArt_IdArticu) AS articulo_id,
    TRY_CONVERT(decimal(20,6), l.Recibidas) AS unidades,
    TRY_CONVERT(decimal(20,6), l.ImportePuc) AS precio_unitario,
    CAST(NULL AS decimal(20,6)) AS descuento_linea,
    CAST(NULL AS varchar(20)) AS descuento_linea_tipo,
    TRY_CONVERT(decimal(20,6), l.Importe) AS importe_neto,
    CAST(NULL AS decimal(20,6)) AS impuesto_linea,
    CAST(NULL AS decimal(20,6)) AS coste_historico,
    TRY_CONVERT(decimal(20,6), l.UBonificar) AS bonificacion_unidades,
    CAST(NULL AS varchar(100)) AS numero_pedido,
    CAST(NULL AS bit) AS eliminado_logicamente,
    TRY_CONVERT(bit, l.Baja) AS linea_eliminada
FROM {{TABLE:dbo.Recep}} AS r
LEFT JOIN {{TABLE:dbo.LINEARECEP}} AS l ON l.IdRecepcion = r.IdRecepcion
""";

    // dbo.Sinonimo se extrae completo, sin TOP 1000. Las tres columnas son texto:
    // se conservan ceros iniciales y relaciones múltiples de un artículo.
    // IdAplicacion forma parte de la clave del origen para no perder equivalencias.
    private const string SynonymsSnapshot = """
SELECT DISTINCT
    CONCAT(
        LTRIM(RTRIM(CONVERT(varchar(100), s.IdArticu))), '|',
        LTRIM(RTRIM(CONVERT(varchar(50), s.IdAplicacion))), '|',
        LTRIM(RTRIM(CONVERT(varchar(200), s.Sinonimo)))) AS origen_id,
    LTRIM(RTRIM(CONVERT(varchar(100), s.IdArticu))) AS articulo_id,
    LTRIM(RTRIM(CONVERT(varchar(50), s.IdAplicacion))) AS aplicacion_id,
    LTRIM(RTRIM(CONVERT(varchar(200), s.Sinonimo))) AS codigo
FROM {{TABLE:dbo.Sinonimo}} AS s
WHERE NULLIF(LTRIM(RTRIM(CONVERT(varchar(100), s.IdArticu))), '') IS NOT NULL
  AND NULLIF(LTRIM(RTRIM(CONVERT(varchar(200), s.Sinonimo))), '') IS NOT NULL
""";

    // Tabla confirmada Farmatic.dbo.Vendedor.
    // Sin marca temporal de actualización: fotografía completa diaria.
    // El color se conserva como entero origen, SIN suponer RGB/ARGB.
    private const string VendorsSnapshot = """
SELECT
    CONVERT(varchar(100), v.IDVENDEDOR) AS origen_id,
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(255), v.NOMBRE))), N'') AS nombre,
    NULLIF(LTRIM(RTRIM(CONVERT(nvarchar(40), v.TIPO))), N'') AS tipo,
    TRY_CONVERT(bigint, v.ColorVentas) AS color_ventas
FROM {{TABLE:dbo.Vendedor}} AS v
""";

    // Campos añadidos al contrato en esta versión. Permitir NULL solamente para
    // estos campos en SELECT anteriores, sin relajar la validación del resto.
    private static readonly IReadOnlyDictionary<string, HashSet<string>> LegacyOptional = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase)
    {
        ["ventas"] = new(StringComparer.OrdinalIgnoreCase) { "descuento_linea", "descuento_operacion" },
        ["ventas_completas"] = new(StringComparer.OrdinalIgnoreCase) { "tipo_linea_origen", "importe_bruto", "descuento_operacion" },
        ["compras"] = new(StringComparer.OrdinalIgnoreCase) { "hora_recepcion", "fecha_hora_recepcion", "numero_pedido", "albaran_id", "condicion_id", "proveedor_nombre", "descripcion", "vendedor_id", "recepcion_actualizada", "recepcion_demorada" },
        ["articulos"] = new(StringComparer.OrdinalIgnoreCase) { "presentacion", "situacion", "puc", "pmc", "proveedor_habitual_id", "fecha_ultima_entrada", "fecha_ultima_salida", "segmento_comercial", "subcategoria", "clasificacion_origen", "clasificacion_confianza", "cn_normalizado" },
        ["proveedores"] = new(StringComparer.OrdinalIgnoreCase) { "direccion", "codigo_postal", "poblacion", "provincia", "web", "descuento" }
    };
    public static bool IsLegacyOptional(string entity, string column) =>
        LegacyOptional.TryGetValue(entity, out var names) && names.Contains(column);

    public static IReadOnlyList<SourceQueryTemplate> All { get; } =
    [

        new("farmatic", "ventas_completas", "Farmatic · ventas (Venta + LineaVenta)",
            SalesDocuments.TrimEnd() + "\nWHERE v.FechaHora >= @desde AND v.FechaHora < @hasta",
            SalesDocuments.TrimEnd(), "incremental",
            "Una cabecera por ticket y sus líneas; se conservan descuentos, signos y TipoVenta original. No hay fecha técnica de modificación: relectura 7 días y reconciliación completa periódica. Revisar importes y anulaciones antes de producción.",
            10080, 1440),
        new("farmatic", "recepciones_completas", "Farmatic · compras (Recep + LINEARECEP)",
            ReceiptDocuments.TrimEnd() + "\nWHERE r.Fecha >= CONVERT(date, @desde) AND r.Fecha < CONVERT(date, @hasta)",
            ReceiptDocuments.TrimEnd(), "incremental",
            "Compras por línea y proveedor, con importe de origen, PUC y unidades bonificadas. Descuentos 1..4 pendientes de interpretar; no confundir ImportePuc con precio bruto. No hay fecha técnica de modificación: relectura 7 días y reconciliación periódica.",
            10080, 1440),
        new("farmatic", "ventas", "Farmatic · líneas de venta (vLineaVenta)",
            SalesSelect.TrimEnd() + "\nWHERE v.FechaHora >= @desde AND v.FechaHora < @hasta", SalesSelect.TrimEnd()),
        new("farmatic", "compras", "Farmatic · cabeceras de recepción (vRecep)",
            ReceptionIncremental, ReceptionHeaders.TrimEnd(), "incremental",
            "Una sola plantilla para las cinco farmacias, sin Descuento2. Solo cabeceras (no hay líneas/importe por artículo). Incremental por Fecha comercial en días completos, con relectura de 7 días: las recepciones registradas con fechas anteriores pueden omitirse; reconciliar con cargas completas periódicas.", 10080, 1440),
        new("farmatic", "articulos", "Farmatic · catálogo de artículos (Articu)",
            ArticlesSnapshot.TrimEnd(), ArticlesSnapshot.TrimEnd(), "snapshot",
            "IdArticu es identificador interno. Catálogo y stock_actual, stock_minimo, stock_maximo, lote_optimo en una única carga de Articu. No inferir CN ni EAN si no están en el origen."),
        new("farmatic", "familias", "Farmatic · familias y superfamilias (Familia/FamiliaAux/SuperFamilia)",
            FamiliesSnapshot.TrimEnd(), FamiliesSnapshot.TrimEnd(), "snapshot",
            "Una única consulta completa diaria. Relación con articulos.familia mediante IdFamilia y farmacia_codigo. Permite familias sin superfamilia. Si un IdFamilia se duplica en una farmacia, se bloquea la importación para evitar asignaciones erróneas.", 180, 1440),
        new("farmatic", "categorias", "Farmatic · maestro de categorías (Categoria)",
            CategoriesSnapshot.TrimEnd(), CategoriesSnapshot.TrimEnd(), "snapshot",
            "Catálogo completo diario, sin filtros de entorno ni nivel. Mantiene la jerarquía original.", 180, 1440),
        new("farmatic", "articulos_categorias", "Farmatic · asignaciones de artículos a categorías (ArticuCat)",
            ArticleCategoriesSnapshot.TrimEnd(), ArticleCategoriesSnapshot.TrimEnd(), "snapshot",
            "Todas las asignaciones, sin seleccionar una sola categoría. Clave candidata artículo + categoría + línea; duplicados bloquean la publicación.", 180, 1440),
        new("farmatic", "sinonimos", "Farmatic · sinónimos y códigos de barras (Sinonimo)",
            SynonymsSnapshot.TrimEnd(), SynonymsSnapshot.TrimEnd(), "snapshot",
            "Todas las equivalencias de dbo.Sinonimo, sin límite TOP; fotografía semanal de cada farmacia y maestro común sin duplicados. No se presupone que IdArticu sea CN oficial ni que todo Sinonimo sea EAN-13.",
            0, 10080),
        new("farmatic", "vendedores", "Farmatic · vendedores (Vendedor)",
            VendorsSnapshot.TrimEnd(), VendorsSnapshot.TrimEnd(), "snapshot",
            "Catálogo completo diario por farmacia. IDVENDEDOR es la clave técnica, NOMBRE puede repetirse y ColorVentas se conserva como entero sin convertir colores. Se vincula por XVend_IdVendedor en ventas y recepciones; probar antes de activar.",
            180, 1440),
        new("farmatic", "proveedores", "Farmatic · maestro de proveedores (vProveedor)",
            SuppliersSnapshot.TrimEnd(), SuppliersSnapshot.TrimEnd(), "snapshot",
            "Carga completa que detecta altas, cambios y bajas. No incluye datos bancarios.")
    ];
}
