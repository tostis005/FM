# Farmétrica Sync · versión técnica 0.21

## Novedades v0.21 · Categorías Farmatic

- Nuevas entidades `categorias` (dbo.Categoria) y `articulos_categorias` (dbo.ArticuCat), por farmacia, sin modificar artículos ni familias.
- Al actualizar, se preparan las dos consultas completas diarias (lote 1000) para cada origen Farmatic, inicialmente **desactivadas**. También se preparan para nuevas farmacias y tras restaurar una configuración.
- En Consultas SQL → Herramientas de mantenimiento → Preparar categorías se pueden añadir consultas faltantes sin duplicar ni sobrescribir las existentes.
- Antes de activar, probar **Ver primeros 100** en cada origen, comprobar clave y conteos completos, y cargar primero categorías, después asignaciones. Almacén debe validarse por separado.
- Se conservan todas las relaciones, jerarquía y atributos; no se presupone significado de Entorno, Tipo, Valor o Nivel1–8. La clave candidata de asignación es artículo + categoría + línea; el destino bloquea duplicados y snapshots vacíos o anómalamente reducidos.
- Las tablas se crean automáticamente al sincronizar en el esquema PostgreSQL configurado; enlazar siempre por `farmacia_codigo`. No se modifican informes históricos todavía.


Sincronizador configurable para el servidor Windows del cliente con Farmatic / SQL Server y conexiones a otras farmacias mediante Linked Servers. Procesa los cambios de ventas, compras, artículos (con existencias integradas), proveedores y entidades adicionales hacia **PostgreSQL**. Panel web local y servicio en segundo plano.

> **Estado de entrega:** código y compilación Windows automatizada mediante GitHub Actions. **No se ha validado con el SQL Server Farmatic ni con el PostgreSQL de Contabo reales**. Comprobar primero en preproducción; no incluye credenciales.


## Novedades v0.20 · AMP retirado y migración entre equipos

- **AMP:** se elimina automáticamente el origen de código exacto `AMP` al arrancar,
  junto con sus consultas y cursores locales. Los registros de historial se
  conservan para auditoría y **no** se borran tablas ni registros de PostgreSQL.
  Ese código ya no se puede volver a dar de alta desde el panel.
- **Almacén:** se reconoce Abadía (`ABA`), aunque su nombre aparezca como
  «Abadía» o «Avadía», y se crea una única fuente `ALMACEN` de conexión
  directa contra la base `Almacen`. Las consultas existentes del origen
  directo se copian preservando activación, SQL y horarios. Revisar el
  almacén en la sección Farmacias después de actualizar.
- **Exportar / importar:** la sección global **Exportar / importar** genera
  un fichero único `.fmsyncbak` (AES-256-GCM, PBKDF2-HMAC-SHA256,
  350.000 iteraciones) con los orígenes, credenciales SQL Server, destino
  PostgreSQL, configuración SSH/SMTP, consultas, entidades, calendarios
  y checkpoints confirmados. Requiere contraseña de traslado de al menos
  12 caracteres, elegida por el administrador.
- Para instalar en otra máquina: (1) exportar el fichero desde el panel
  antiguo y guardar su contraseña; (2) **detener el servicio antiguo**;
  (3) instalar la versión nueva e inicializar el administrador local;
  (4) importar fichero y contraseña desde **Exportar / importar**;
  (5) revisar la identidad Windows del servicio y las rutas a claves SSH;
  (6) probar conexiones y ejecutar las importaciones. La importación
  sustituye la configuración existente y no se permite mientras haya
  trabajos en cola o ejecución.
- **Seguridad:** el fichero se cifra antes de salir del servicio. Las
  contraseñas se re-cifran con la protección DPAPI del equipo de destino.
  Ni la contraseña del panel, ni sus claves DPAPI, ni el historial antiguo
  se trasladan. Nunca enviar el fichero y su contraseña juntos.
  Las claves privadas SSH son archivos externos y deben copiarse aparte.

## Nuevo origen Almacén desde Avadía

Al actualizar una instalación con una única farmacia Farmatic de conexión
directa identificada como Avadía o Navadía, se crea automáticamente
Almacén (código ALMACEN; base SQL Server Almacen, sin tilde).
Se utilizan el mismo servidor SQL, usuario, contraseña cifrada, autenticación,
TLS, zona horaria y habilitación de Avadía, sin Linked Server.

Se replican todas las fuentes realmente configuradas para Avadía:
artículos/stock, ventas, recepciones/compras, proveedores, familias,
vendedores y sinónimos, cuando existan. Cada consulta conserva SQL completo
e incremental, periodicidad, modo, lote, alertas y activación originales;
se le asignan IDs nuevos y no se copian historiales ni checkpoints.
Las macros TABLE ya resuelven la base propia; los SQL con referencias
explícitas Farmatic.dbo se adaptan a Almacen.dbo.

La migración es aditiva y repetible: no modifica las farmacias originales,
no sobrescribe fuentes del almacén ya existentes y solo añade las fuentes
que falten en reinicios posteriores. Si no coincide el nombre, también se reconoce el único origen
Farmatic directo con base Farmatic. Si existen varios candidatos o falta
la conexión directa, no se crea el almacén automáticamente.

Antes de actualizar, realizar copia segura de ProgramData/FarmetricaSync.
Tras reiniciar, comprobar en Farmacias la conexión y en Consultas SQL
las fuentes nuevas. Si estaban activas en Avadía también estarán activas
en Almacén: validar acceso real a SQL Server y PostgreSQL antes de instalar
en producción. No hay validación sobre las bases reales del cliente.

## Reejecución masiva y navegación con URL real (0.19)

- En **Consultas SQL** aparece **Ejecutar todas**, junto a **Nueva consulta**.
  Una confirmación muestra cuántas fuentes activas hay. La acción añade
  todas las fuentes **activas** de farmacias **habilitadas** a la cola
  exclusiva del servicio, sin cambiar su programación ni sus checkpoints.
  Trabajos ya pendientes o ejecutándose **no se duplican**; el resultado
  informa de los añadidos y de los que ya estaban pendientes.
- Los incrementales con SELECT completo configurado y sin primera carga
  confirmada se encolan como **carga inicial completa**, no como
  incremental sin base. El resto ejecuta su política normal, respetando
  el orden secuencial. La operación no activa consultas desactivadas.
- El botón de ejecución masiva no hace conexiones SQL sincrónicas desde
  el navegador: confirma el **encolado**, no la finalización de los
  trabajos. Para ver resultados, errores y progreso se utiliza Historial.
- Los enlaces del menú son ahora **navegaciones nativas** a
  `/resumen`, `/farmacias`, `/consultas`, `/entidades`,
  `/postgresql`, `/alertas` e `/historial`, no clics
  interceptados por `pushState`. La ruta inicial `/` redirige
  a `/resumen`; la ruta elegida se mantiene tras F5 y se sirve desde
  `index.html` mediante el fallback del servicio. Se ha versionado
  el JavaScript/CSS para evitar caché de una interfaz antigua.

**Actualización:** extraer el ZIP completo y ejecutar
`scripts/instalar-servicio.ps1` como administrador, conservando
`ProgramData/FarmetricaSync`. La misma instalación mantiene las
sincronizaciones y credenciales anteriores. Validar primero en el
servidor de pruebas y comprobar el servicio Windows antes de operar.

## Sinónimos de Farmatic y URLs independientes (0.18)

El panel local utiliza ahora rutas reales: `/resumen`, `/farmacias`,
`/consultas`, `/entidades`, `/postgresql`, `/alertas` e
`/historial`. F5, atrás/adelante y enlaces directos mantienen la sección
mediante History API y el fallback interno de ASP.NET Core. Los enlaces
antiguos `/#/historial` se redirigen al nuevo formato.

Al actualizar, se crea **una fuente activa por cada farmacia Farmatic**
que aún no tenga la entidad `sinonimos`, con periodicidad predeterminada
de **7 días (10080 minutos)**. No altera trabajos existentes ni reactiva
los desactivados. Las farmacias que se creen después reciben también la
fuente. Desde Consultas SQL puede previsualizarse o modificarse su
planificación. La primera ejecución completa requiere acceso al destino
PostgreSQL y a `dbo.Sinonimo`.

El SELECT trae **toda** `Farmatic.dbo.Sinonimo` sin `TOP`, con
`IdArticu`, `IdAplicacion` y `Sinonimo`. Los identificadores permanecen
como texto y conservan los ceros iniciales. La clave de origen incluye
los tres campos: permite varios códigos por artículo y más de una
aplicación. Los códigos no numéricos o de longitudes distintas de EAN-13
se conservan como sinónimos de Farmatic; no se inventa un EAN válido.

En PostgreSQL se mantienen:

- `<esquema>.sinonimos`: fotografía transaccional de cada farmacia,
  con `farmacia_codigo`, `origen_id`, `articulo_id`, `aplicacion_id`
  y `codigo`. Una farmacia no borra los datos de otra.
- `<esquema>.sinonimos_maestro`: maestro unificado, una fila única por
  `(articulo_id, codigo)` procedente de cualquiera de las farmacias.
  Índice en `codigo` para buscar por código de barras. Se eliminan
  entradas del maestro solo si ya no existen en **ninguna** farmacia.

**Consulta de resolución de códigos de barras:**

```sql
SELECT articulo_id, codigo
FROM farmetrica.sinonimos_maestro
WHERE codigo = '8470002076747';
```

Si el mismo código apunta a distintos artículos, la consulta devuelve
todos; no se adjudica arbitrariamente. `IdArticu` se conserva como
identificador de Farmatic, **sin asumir que sea el CN oficial**.
Para vincular artículos de una farmacia concreta usar `sinonimos`
por `farmacia_codigo` y `articulo_id`. La aplicación SaaS podrá
añadir búsqueda por EAN sobre este maestro en una actualización posterior.

Antes de actualizar, copiar de forma segura el directorio de configuración
existente. Ejecutar el instalador del ZIP como administrador, sin borrar
ProgramData, y comprobar los logs e historial de las nuevas fuentes.

## Supervisión central desde Farmétrica (nuevo en 0.17)

El servicio Windows emite un **pulso cada 60 segundos** directamente a PostgreSQL, aunque
no haya ventas, aunque Farmatic esté sin actividad o aunque una VPN remota esté caída.
Publica por cada trabajo su farmacia, entidad, activación, intervalo en minutos,
hora diaria (si procede), zona horaria, siguiente ejecución prevista,
último intento, último fin, último éxito, estado/error y los últimos contadores.
También transmite un historial idempotente de las últimas 250 ejecuciones confirmadas.

En el esquema de destino PostgreSQL se crean automáticamente dos tablas:

- fm_sync_monitor: estado actual, frecuencia, planificación y latido independiente del ERP.
- fm_sync_ejecuciones: historial de ejecuciones y errores.

No se copian contraseñas, cadenas de conexión ni SQL de los trabajos.
El usuario PostgreSQL debe disponer de permiso para crear tablas/índices en
el esquema de destino la primera vez. Los fallos de publicación del estado no
interrumpen las importaciones; se vuelven a enviar los últimos resultados en
el próximo pulso. La aplicación web requiere desplegar la API de la misma
funcionalidad para leerlos.

**Semáforos:** rojo al detectar un error del último intento, un retraso superior
a un intervalo respecto del siguiente horario, o un latido ausente durante más
de dos intervalos. Ámbar si vence el horario o falta confirmación. Verde con
último éxito y servicio comunicando. Gris para trabajos desactivados o sin
supervisión. La falta de nuevas ventas/recepciones no provoca un error.

**Reintentos tras VPN caída:** un trabajo de 60 minutos vuelve a ser elegible 60
minutos después de la **finalización** del intento fallido, no cada cinco minutos.
Si es diario a una hora concreta, espera la misma hora del día siguiente.
RetryMinutes permanece únicamente por compatibilidad de configuración antigua;
ya no gobierna la planificación.

### Actualizar un Windows que ya tiene Farmétrica Sync

1. Haz una copia segura de la carpeta ProgramData/FarmetricaSync y del ZIP anterior;
   este directorio contiene secretos cifrados y debe permanecer privado.
2. Extrae **todo** el ZIP en una carpeta temporal (incluye windows y scripts).
3. Ejecuta PowerShell como administrador y, dentro de la carpeta extraída,
   lanza el instalador scripts/instalar-servicio.ps1. El instalador detiene el servicio,
   sustituye los binarios **sin borrar su configuración** y lo vuelve a iniciar.
4. Comprueba que Windows muestra el servicio FarmetricaSync como **En ejecución**.
   Abre http://127.0.0.1:5080 desde el propio servidor.
5. Con acceso al panel SaaS ya actualizado, comprueba que aparecen los
   trabajos por farmacia en Estado. Si no se publican, revisa los logs del
   servicio y los permisos PostgreSQL. CI no valida la
   conectividad con VPN ni bases de datos de producción.

## Orígenes Farmatic de tickets y compras completas (nuevo)

Ya existen dos plantillas SQL con JOIN basadas en tablas reales
de Farmatic verificadas en muestras SSMS:

- `ventas_completas`: `dbo.Venta` + `dbo.LineaVenta`, mediante
  `IdVenta` y `IdNLinea`. Preserva totales de ticket, impuestos,
  cantidades firmadas, PVP, descuentos e importes netos originales.
- `recepciones_completas`: `dbo.Recep` + `dbo.LINEARECEP`,
  mediante `IdRecepcion` y `IdNLinea`. Preserva proveedor, unidades
  recibidas, coste unitario de origen, importes y unidades bonificadas.

Las entidades anteriores `ventas` y `compras` siguen disponibles
para instalaciones existentes y **no se sobrescriben**. Los nuevos
trabajos se crean desactivados; antes de habilitarlos hay que
aplicar migración `016_modelo_documental.sql`, previsualizar y comparar
una muestra con Farmatic. No hay fecha técnica de modificación
confirmada: programar reconciliaciones completas además del incremental
con 7 días de solapamiento. Pendientes de verificar estados de
anulación y el significado financiero de los descuentos de compras.
Consulta `docs/MODELO_DOCUMENTAL_V2.md` para el mapeo y las
limitaciones por campo.

## Nueva fuente Farmatic: vendedores

Se añade la entidad `vendedores`, con cuatro columnas del
origen confirmado `Farmatic.dbo.Vendedor`:

| Origen | Destino | Observaciones |
| --- | --- | --- |
| `IDVENDEDOR` | `origen_id` (texto) | Clave técnica estable dentro de la farmacia |
| `NOMBRE` | `nombre` (texto) | Se eliminan espacios de relleno; puede haber nombres repetidos |
| `TIPO` | `tipo` (texto) | Se guarda sin interpretar códigos desconocidos |
| `ColorVentas` | `color_ventas` (entero) | Se conserva el valor de origen; sin inferir formato RGB |

**En el panel, Consultas SQL → Preparar vendedores** crea una fuente
`snapshot` por farmacia Farmatic configurada, **desactivada**.
Previsualizar y activar después de comprobar la consulta. Se
reconcilia la tabla completa una vez cada 24 horas, puesto que el
origen no facilita fecha técnica para sincronización incremental.
La tabla PostgreSQL `<esquema>.vendedores` se crea automáticamente
al realizar la primera sincronización y mantiene la clave compuesta
`(farmacia_codigo, origen_id)`. No precisa migración manual para
esta fuente. Una carga fallida no borra registros anteriores.

La vinculación con ventas se puede realizar por
`vendedores.origen_id = Venta.XVend_IdVendedor`, siempre **dentro de la
misma farmacia**; con recepciones, por `Recep.XVend_IdVendedor`.
`NOMBRE` jamás sirve de clave. La nueva fuente *solo incorpora el
catálogo*: no añade automáticamente informes personales ni modifica
las métricas de ventas existentes.

**Privacidad:** los nombres de los trabajadores permanecen en la
base de datos privada del cliente. No incluir sus registros reales,
credenciales ni muestras nominativas en GitHub o datos de demo pública.

## Programación de trabajos y conexiones intermitentes

**Una fuente fallida NO utiliza reintentos rápidos.** Si eliges «Cada hora»,
el siguiente intento será al menos una hora **después de finalizar** el
anterior, haya terminado bien o por caída de VPN/SQL Server/SSH/PostgreSQL.
«Cada 6 horas» y demás intervalos respetan exactamente la misma regla.
El campo anterior `RetryMinutes` se mantiene solo para poder leer
configuraciones antiguas; **ya no gobierna el planificador** ni aparece
en el formulario. El último fin se guarda en `LastCompletedUtc`, de
modo que reiniciar Windows tampoco provoca reintentos inmediatos.
Los puntos de control de lectura (`WatermarkUtc`) solo avanzan
después de una publicación confirmada. Por tanto, cuando vuelve la
conectividad el siguiente ciclo programado recupera los cambios pendientes
dentro de las garantías de las fuentes SQL configuradas. Si el SELECT usa
fecha comercial y no fecha técnica de modificación, siguen siendo necesarias
reconciliaciones históricas para cambios retroactivos.

En **Consultas SQL → Editar**, seleccionar **Cada día** permite indicar
una **hora local de la farmacia** (`HH:mm`, por ejemplo `08:30`). El
servidor utiliza su zona horaria configurada y reconoce los cambios
de horario de verano/invierno: una hora inexistente se mueve al primer
instante válido, y una hora repetida solo se ejecuta una vez.
Si el servicio no estaba arrancado a la hora prevista, realiza una
única ejecución pendiente cuando vuelve a funcionar, nunca una por
cada día perdido. Para trabajos diarios antiguos que no tengan una
hora indicada se mantiene la periodicidad móvil original.

Los botones manuales **Ejecutar** y **Carga completa** continúan
disponibles; una ejecución manual no activa un bucle automático.
No se crean nuevos trabajos, no se cambian consultas SQL ni
se modifican las farmacias al aplicar esta actualización.

## Funcionalidades incluidas

- Servicio Windows que arranca con el sistema y opera sin sesión de usuario iniciada.
- Panel web español `http://127.0.0.1:5080` con contraseña admin y sesión protegida.
- Primer conector `Farmatic` (motor SQL Server), conexiones directas o por Linked Server desde el servidor central.
- Configuración multi-farmacia; mapeo SQL independiente por entidad y farmacia, con macro `{{TABLE:dbo.Tabla}}`.
- Entidades definidas con columnas y tipos (4 estructuras de partida + editor de nuevas entidades).
- PostgreSQL configurable: servidor, base de datos, usuario, esquema y SSL; creación automatizada de tablas y columnas **aditivas**.
- **Procesamiento de grandes volúmenes:** lector SQL Server en streaming, lotes editables de 100–20.000 filas, recuentos de tipo `long`, transacción PostgreSQL completa sin límite fijo total.
- **Políticas por fuente:** `incremental` para solo altas inmutables (`ON CONFLICT DO NOTHING`) y `snapshot` para maestros (comparación de altas, cambios, bajas en la misma transacción).
- **Dos consultas por farmacia y entidad:** SELECT de carga completa inicial/manual y SELECT incremental periódico (`@desde`, `@hasta`). También disponible la fotografía completa programada. La carga completa reemplaza solo los registros de esa farmacia en una transacción; tras completarla, establece el checkpoint del incremental. Si has configurado una consulta completa, el incremental automático no arranca hasta la primera carga completa satisfactoria. Frecuencia entre 5 minutos y una semana.
- Persistencia de estado y reanudación con checkpoint al confirmar la escritura; el siguiente intento tras fallo espera la periodicidad configurada; historial de las últimas 10.000 ejecuciones con filtros por farmacia, entidad y estado, fechas, duración, registros extraídos/insertados/actualizados/eliminados/repetidos.
- Alertas SMTP mediante STARTTLS con correo de prueba, destinatarios globales o específicos de cada fuente, aviso de recuperación opcional y control de repetición (máximo una por consulta/hora).
- Secrets cifrados con ASP.NET Core Data Protection, con claves protegidas por DPAPI en Windows y carpeta `ProgramData` con ACL restringidas por el instalador.
- Escritura por COPY binario en tabla temporal y UPSERT transaccional en PostgreSQL.

## Arquitectura

```text
Farmacias Farmatic / SQL Server
          │         │
       Linked Servers / conexión SQL directa
          │         │
      Windows Server del cliente
      Farmétrica Sync (servicio Windows .NET 10)
          ├─ Interfaz web en localhost:5080
          ├─ Conector Farmatic (ampliable a futuros conectores)
          ├─ Consultas SQL y planificador
          ├─ Estado y credenciales cifradas en ProgramData
          └─ COPY/UPSERT ── TLS ──> PostgreSQL (esquema farmetrica)
```

## Carga completa seguida de incremental (flujo recomendado)

1. Crear la farmacia y verificar conexión. Elegir entidad de destino (ventas, compras, artículos con existencias, proveedores...).
2. En **Consultas SQL**, crear un trabajo con `Modo = Incremental`. Configurar **dos SELECT diferentes**: **SELECT de sincronización periódica** (`@desde`, `@hasta` y campo de última modificación) y **SELECT de carga completa** (sin filtro por fecha).
3. Activar el trabajo, guardar y pulsar **Carga completa**. Requiere confirmación y se ejecuta en una cola exclusiva.
4. Comprobar que el historial muestra una carga completa correcta y contar registros en PostgreSQL. El servicio habilita entonces el modo incremental horario automáticamente.
5. La pantalla Historial muestra el tipo de ejecución, último checkpoint y última carga completa; se puede repetir el proceso manual cuando sea necesario.

**Protecciones:** carga completa rechazada si devuelve cero filas; si antes había al menos 20 filas y la extracción disminuye más del 50%, se bloquea. La consulta completa sustituye solo las filas de la farmacia seleccionada **en una transacción**, nunca la tabla entera. El checkpoint incremental solo avanza al finalizar una escritura completa con éxito. Los reintentos solapan un intervalo configurable (180 minutos por defecto) y retrasan 5 minutos el cierre de ventana para absorber retrasos de publicación. No se buscan modificaciones ni borrados en fuentes incrementales de solo altas. Los borrados y correcciones se reconcilian únicamente en las fuentes configuradas como carga completa.

**Carga de grandes volúmenes (v0.3):** sin límite artificial de 100.000 filas ni límite total por ejecución. El conector SQL Server lee en streaming y envía bloques configurables de **100 a 20.000 filas (5.000 por defecto)**. No se guarda toda la consulta en memoria. Los incrementales realizan inserciones idempotentes por bloque dentro de una sola transacción PostgreSQL; una falla provoca rollback y el checkpoint no avanza. En una carga completa, los bloques se acumulan en una tabla temporal PostgreSQL (en disco del servidor PostgreSQL si resulta necesario), se verifican los recuentos, y **solo al final** se reemplazan los registros de la farmacia, de modo atómico. Si se interrumpe el proceso, debe reintentarse la carga (no hay reanudación física a mitad de un SELECT), con transacción segura e idempotencia. **En históricos de millones de filas** hay que garantizar almacenamiento temporal, mantenimiento de conexiones largas, capacidad de WAL/replicación y rendimiento; ensayar en preproducción antes de activar, especialmente si PostgreSQL está remoto. Las consultas SQL deben poder devolver el conjunto completo y disponer de claves de origen estables.

## 1. Publicación en un PC con SDK de .NET 10

**No es necesario instalar .NET en el servidor del cliente.** Sí hay que compilar **una vez** en un equipo de desarrollo con SDK de .NET 10 y acceso a NuGet.

Desde PowerShell en el proyecto:

```powershell
.\scripts\publicar-win-x64.ps1
```

Genera `dist\win-x64\` con `FarmetricaSync.exe` autocontenido y los archivos de publicación (incluida la web). Se deben copiar **todos** los archivos generados al equipo del cliente, no solo el `.exe`. Si el servidor es ARM64 o Windows de 32 bits, habrá que cambiar el RID. .NET 10 requiere una versión compatible de Windows Server; verificarla en el cliente.

## 2. Instalación en el servidor Farmatic

1. Hacer copia de seguridad del servidor y acordar con su administrador el uso de CPU, memoria y la identidad de cuenta del servicio.
2. Copiar la carpeta `dist\win-x64` y el script `instalar-servicio.ps1` al servidor (o compartir una carpeta con el proyecto completo).
3. Abrir PowerShell **como administrador** y ejecutar:

```powershell
.\scripts\instalar-servicio.ps1 -Source 'C:\Ruta\win-x64'
```

4. Abrir en **el propio servidor**: `http://127.0.0.1:5080`.
5. Crear la contraseña admin (mínimo 12 caracteres).
6. Configurar el destino PostgreSQL y usar **Probar conexión**.
7. Dar de alta la farmacia central y las demás farmacias con el alias del Linked Server, base de datos remota e identidad SQL.
8. Preparar cada consulta con los campos normalizados. Activarlas **solo después** de probarlas y cuadrar los resultados de referencia.
9. Configurar las alertas SMTP; validar la recepción provocando un fallo controlado en preproducción.
10. Comprobar el historial, los datos en PostgreSQL, permisos, certificados y el reinicio automático del servicio.

Servicio Windows: `FarmetricaSync`. Para actualizar, ejecutar de nuevo `instalar-servicio.ps1` con una nueva carpeta publicada: se detiene el servicio, actualizan los binarios y se conserva la configuración de `ProgramData`.

Para desinstalar: `scripts\desinstalar-servicio.ps1`; por defecto conserva las claves y credenciales de `ProgramData`.

## 3. Credenciales, seguridad y red

- El panel escucha **solo en `127.0.0.1`**. Para administrarlo desde otra máquina, usar una sesión remota al servidor o un túnel protegido. **No cambiar a `0.0.0.0` sin HTTPS, acceso restringido y una revisión de seguridad.**
- Las credenciales de SQL Server y PostgreSQL se cifran mediante Data Protection. Las claves DPAPI en `ProgramData` se mantienen en el **mismo servidor**. Para migrar se requiere procedimiento de backup seguro específico, o reintroducir credenciales en la nueva máquina.
- SQL Server: usar cuenta de solo lectura. Con autenticación Windows, la cuenta que se autentica es **la identidad del servicio Windows**, no el usuario que abre el navegador. LocalSystem puede no tener permisos válidos en Linked Servers de otro dominio. Se recomienda una cuenta de servicio de dominio o gMSA correctamente configurada por TI y con lectura mínima; asignar también ACL a `ProgramData` para esa cuenta antes de cambiar la identidad del servicio.
- SQL Server usa `Encrypt=Mandatory;TrustServerCertificate=false` por defecto. Existe una **excepción explícita por farmacia** («Aceptar certificado SQL Server no verificado»), útil para validar instalaciones antiguas en red aislada, pero omite la autenticación del servidor y requiere aprobación de TI. Priorizar certificados TLS confiables en producción.
- PostgreSQL usa `VerifyFull` como modo SSL recomendado. `VerifyCA` y `Require` se pueden seleccionar; `Require` **no verifica la identidad del servidor**, por lo que solo se admite tras analizar el riesgo.
- PostgreSQL requiere permisos `CREATE` sobre el esquema o ejecutar previamente las migraciones DBA. Para operación de menor privilegio, el DBA puede ejecutar `docs/esquema-postgresql.sql` y asignar al servicio permiso de lectura/escritura en las tablas, aunque la comprobación de DDL en cada ejecución debe revisarse en un endurecimiento de producción.
- SMTP admite STARTTLS (normalmente puerto 587), no SMTPS implícito (465).
- La contraseña de administrador no tiene recuperación automática desde la UI. Definir procedimiento de custodia y backup.

## 4. Contratos SQL y datos

Ver `docs/MAPEO_FARMATIC.md` y `docs/esquema-postgresql.sql`.

- Cada consulta debe devolver **todas las columnas** declaradas por la entidad. Debe incluir `origen_id` único por farmacia y entidad.
- `farmacia_codigo` y `sincronizado_en` los añade el motor. Clave primaria (`farmacia_codigo`, `origen_id`). No se confunden registros iguales de farmacias distintas.
- El modo incremental necesita fecha de última **modificación**, no simplemente fecha comercial de venta; usa `@desde` y `@hasta` para evitar perder correcciones.
- Los snapshots por farmacia **reemplazan** sus filas en una misma transacción. Como protección ante pérdidas, se bloquean si el SELECT devuelve cero filas o menos de la mitad de los registros existentes (para conjuntos previos de 20 o más registros). Estas circunstancias exigen una revisión y ajuste deliberado; no se deben eliminar filas por sorpresa.
- El sistema no importa borrados físicos incrementales. Verificar borrados, devoluciones y rectificaciones antes de operar con datos críticos.
- Las consultas admiten millones de filas mediante lectura streaming y bloques configurables; cada ejecución es una transacción atómica y un fallo vuelve a procesar la consulta desde su checkpoint anterior. En historiales muy grandes, vigilar tiempo de transacción, almacenamiento temporal y WAL. Una futura mejora será reanudación real desde el último bloque mediante paginación estable y marcas persistentes.
- El esquema nuevo puede ganar columnas desde la interfaz, pero **no** se automatizan cambios de tipo ni eliminación de columnas; requieren migraciones y coordinación con la web de Farmétrica.
- Cada farmacia define una zona horaria (por defecto `Romance Standard Time` para España); `@desde` y `@hasta` se convierten a la hora local SQL Server, mientras que los checkpoints se guardan en UTC. Para cambios de hora se utiliza solapamiento de 180 minutos; con fechas locales ambiguas en el cambio de horario de invierno no es posible garantizar captura perfecta sin Change Tracking/CDC. Las columnas `timestamp` conservan la hora entregada por SQL Server sin huso horario. Para expansión internacional hace falta añadir normalización explícita a UTC y la zona horaria de cada farmacia.

## 5. Desarrollo local

```powershell
cd src\FarmetricaSync
dotnet restore
dotnet run
```

En Windows se guarda el estado en `%ProgramData%\FarmetricaSync`. Para pruebas de desarrollo puede configurarse una variable `FARMETRICA_SYNC_DATA` que apunte a una carpeta temporal **no compartida**. La protección DPAPI específica de Windows solo se activa en Windows; en otros sistemas no se debe considerar seguro para producción sin revisar el almacén de claves.

**No utilizar el servidor productivo Farmatic como equipo de desarrollo.** Compilar y probar fuera, luego instalar la publicación autocontenida.

## 6. Limitaciones y siguientes pasos de producto

Esta es una versión técnica inicial que necesita pruebas de compilación y una integración real. Antes de producción conviene añadir tests automatizados contra SQL Server/PostgreSQL de prueba, alertas de falta de sincronización (no solo fallos), monitorización de espacio y latencia, migraciones/versionado de entidades, backfills grandes reanudables por página, recogida de borrados por CDC/Change Tracking y una integración controlada entre nuevas entidades y las pantallas/reportes de Farmétrica.

El servicio escribe **directamente en PostgreSQL**, tal como se acordó. Si el destino pasa a alojarse en Internet, la alternativa con **API de ingesta autenticada** puede ser preferible a abrir PostgreSQL públicamente; no exponer puerto 5432 a Internet sin una conexión privada y controles de red.

## v0.4: políticas y garantías de sincronización

**Una política por farmacia y entidad** (p. ej., `ventas` incremental, `proveedores` completa):

- **Incremental de solo inserciones:** el SELECT debe utilizar `WHERE FechaAlta >= @desde AND FechaAlta < @hasta` o un filtro semánticamente equivalente, devolver un `origen_id` estable e inmutable y consultar una fecha de alta **fiable** (no fecha comercial editable). Se extraen los lotes en streaming. El destino ejecuta `ON CONFLICT ... DO NOTHING` con PK `(farmacia_codigo, origen_id)`; las relecturas, los reinicios y los solapamientos no cambian filas anteriores y se cuentan como «ya presentes». El checkpoint local avanza solo después del commit de todos los lotes en PostgreSQL. Si el servicio cae después del commit pero antes de guardar el checkpoint, releerá los datos y el conflicto los ignorará sin duplicarlos. Se recomiendan 180 minutos de solapamiento y 5 de demora de seguridad, editables por trabajo.
- **Completa con reconciliación:** extracción total a staging PostgreSQL, comparación de claves y valores, cálculo de nuevas/modificadas/ausentes, y aplicación de cambios y bajas **en una transacción**. Sin borrado masivo previo; los registros inalterados no se reescriben. Si se cae a mitad, rollback del conjunto y conservación del estado anterior.
- **Auditoría:** hasta 10.000 ejecuciones locales, paginación de 100, filtros por farmacia, entidad y error/éxito, y exportación CSV de la página visible. El historial muestra número de leídos, insertados, actualizados, eliminados y ya presentes, rango UTC y duración.
- **Avisos:** SMTP STARTTLS (normalmente 587), correo de prueba desde el panel, lista de destinatarios global y destinatarios opcionales por fuente. Notificación de recuperación opcional.
- **Identidad visual:** icono aprobado con cruz y flecha, PNG transparentes de varios tamaños, favicon y `.ico` de Windows.

**Límite de garantía:** la ausencia de duplicados está protegida por PK y `DO NOTHING` mientras `origen_id` sea estable. Para garantizar ausencia absoluta de pérdidas, SQL Server debe ofrecer una marca de inserción **monótona respecto a visibilidad/commit**, o una garantía contractual de máximo retraso y un intervalo de solapamiento mayor que dicho retraso. Si una fila nueva aparece días más tarde con `FechaAlta` de hace meses, un filtro por «última fecha» no puede descubrirla y ninguna aplicación puede prometer captura perfecta sin releer ese periodo o utilizar un registro de cambios/cursor de commit. Cambios de hora en marcas de tiempo locales también requieren especial atención: preferir UTC en origen. Antes de producción, validar estas condiciones con Farmatic y comparar contadores y máximos durante varios ciclos, simulando retrasos, caídas, reinicios y reintentos.

**Compilación:** la fuente está preparada para publicar Windows x64 con `scripts/publicar-win-x64.ps1`. Esta revisión necesita una compilación .NET y pruebas de integración sobre SQL Server y PostgreSQL del cliente; no se afirma que esté probada en un servidor real.

## Condiciones para una incremental sin omisiones

- La fecha usada en `@desde`/`@hasta` debe ser una **fecha de alta o de publicación fiable**, no una fecha comercial retroactiva: si se incorpora una venta antigua hoy con fecha de ayer, una ventana demasiado corta no la detectará.
- Las consultas deben filtrar con límites coherentes con el contrato `>= @desde AND < @hasta`, y devolver `origen_id` **estable y único por farmacia/entidad**.
- Configurar `ReplayMinutes` al menos igual al mayor retraso conocido de publicación; si el retraso no tiene cota, no puede prometerse extracción exhaustiva mediante filtro temporal. Hará falta una secuencia monotónica del origen, CDC/Change Tracking o conciliación periódica.
- Las transacciones PostgreSQL y `ON CONFLICT DO NOTHING` evitan registros repetidos al reintentar o solapar ventanas. El checkpoint solo se confirma después de que todos los lotes hayan sido escritos satisfactoriamente.
- Para comprobar ausencia de pérdidas hay que cotejar recuentos y claves reales entre SQL Server y PostgreSQL en las pruebas del cliente, incluyendo ventas con la misma marca temporal y reinicios en mitad de un lote.

## v0.5 · Plantillas, descuentos y pruebas antes de guardar

- El formulario de Consultas SQL precarga la plantilla de ventas si la farmacia es Farmatic y la entidad es `ventas`. Las dos variantes son editables y hay una opción para recuperar el SELECT estándar.
- `descuento_linea` (Farmatic `DescuentoLinea`) y `descuento_operacion` (`DescuentoOpera`) son columnas numéricas independientes. No se suman ni se interpreta aún si son porcentajes o importes.
- `farmacia` se genera automáticamente desde el código de farmacia y es equivalente a `farmacia_codigo` (clave interna). No introducirla en SELECT personalizados.
- Las conexiones de Farmatic/Linked Server, PostgreSQL y SMTP pueden comprobarse desde los formularios **antes de guardar**.
- En Consultas SQL, la vista previa permite seleccionar intervalo de fechas y leer **hasta 100 filas** tanto para incremental como completa. No escribe ni crea tablas en PostgreSQL. Para previsualizar una consulta, la farmacia y entidad deben haberse guardado previamente.
- Las configuraciones previas no se sobreescriben. Si la consulta de ventas antigua omite descuentos, se rellenan `NULL` hasta que se modifique su SELECT.
- Para asegurar continuidad incremental con el filtro `FechaHora`, verificar que es fiable como timestamp de alta inmutable y que no se publican filas después de vencer el solapamiento de seguridad.

Las consultas de ventas deben configurarse para cada instalación tras verificar los alias; no se incluyen extractos particulares de farmacias en el repositorio público.

## v0.6 · Conexión PostgreSQL por SSH

En la pestaña PostgreSQL puedes habilitar **Túnel SSH** integrado, autenticar por contraseña o clave privada, fijar la huella SHA256 del VPS, probar SSH **sin contraseña de PostgreSQL**, probar la conexión completa y guardar la configuración para que cada ejecución abra y cierre su propio túnel. La cuenta del servicio Windows debe poder acceder a cualquier clave privada configurada. Se mantiene el modo de conexión PostgreSQL directa para otros entornos.

Instrucciones paso a paso: [Conexión Docker/Contabo mediante SSH](docs/CONEXION_CONTABO_SSH.md). Se usa SSH.NET 2026.0.0 y la conexión se limita a loopback local; no es necesario exponer el puerto 5432 a Internet.

## v0.7 · Navegación y progreso en vivo

- Cada apartado de Farmétrica Sync tiene una ruta independiente: `/resumen`, `/farmacias`, `/consultas`, `/entidades`, `/postgresql`, `/alertas`, `/historial`. En Windows abre `http://127.0.0.1:5080/historial`, por ejemplo. Recargar la página o utilizar Atrás/Adelante mantiene el apartado; el servidor sirve la interfaz para rutas directas.
- El historial y resumen combinan el histórico terminado con ejecuciones activas (`En cola` / `Ejecutando`). Cada 3 segundos el historial consulta el servicio para mostrar la **fase actual**, tiempo transcurrido, lotes procesados y filas procesadas. Los resultados no se marcan confirmados hasta terminar la transacción.
- **No se inventan porcentajes**: sin recuento total de origen, se muestran recuentos reales de filas y lotes, no porcentajes/ETA falsos. Durante cargas completas se refleja la fase de comparación y confirmación PostgreSQL.
- El progreso vive en memoria del servicio Windows, no en la pestaña del navegador: cerrar o recargar el navegador no detiene la sincronización. Después de reiniciar el servicio, las ejecuciones que estuvieran en curso se marcan como interrumpidas y **el checkpoint incremental no se adelanta**.
- Nuevos endpoints del panel `/api/config` y `/api/runs` incorporan las ejecuciones en curso. El acceso sigue limitado a la sesión autenticada.

Validación automatizada en GitHub Actions (Node.js smoke test y compilación Windows). Aún pendiente verificar cargas reales SQL Server → Contabo con decenas de miles de registros y cortes de conexión en entorno del cliente.

## v0.8 · Incremental Farmatic corregido y periodicidad por fuente

- Corrección de sintaxis SQL `AS vWHERE` en la plantilla por defecto de ventas de Farmatic. Se separan `FROM ... AS v` y `WHERE v.FechaHora >= @desde AND v.FechaHora < @hasta` mediante salto de línea explícito.
- Reparación puntual de las consultas de ventas de Farmatic ya guardadas que contengan exactamente el defecto anterior. No reescribe otras consultas SQL personalizadas, ni cambia el cursor incremental, ni repite la carga completa.
- En **Consultas SQL → Editar**, selección de periodicidad (5–30 minutos, cada 1–12 horas, diaria, cada 2 días, semanal) o minutos personalizados entre 5 y 10080; el servidor conserva una duración en minutos, independiente de la interfaz.
- **Reintento tras error** configurable por fuente, distinto de la periodicidad habitual; por defecto 5 minutos, rango 5–1440 minutos.
- La lista de sincronizaciones muestra la próxima ejecución estimada calculada desde la última correcta o desde el último intento si hubo error.
- Pruebas de regresión .NET para la generación/reparación de SQL: `dotnet run --project tests/SqlTemplateRegression/SqlTemplateRegression.csproj`; las ejecuta automáticamente GitHub Actions antes de generar Windows.

La carga completa ya finalizada de ABA/ventas no debe repetirse; tras actualizar se puede probar la consulta incremental y reanudar desde el cursor confirmado. Las pruebas automatizadas no reemplazan la comprobación real frente al SQL Server del cliente.

## v0.9 · Nuevas plantillas Farmatic

Al crear un trabajo Farmatic para `compras`, `stock`, `articulos` o `proveedores`, la consulta se preconfigura con los SELECT reales de `vRecep`, `Articu` y `vProveedor`. Estas cuatro entidades proponen **carga completa periódica (snapshot)** para detectar altas, cambios y bajas. `ventas` conserva la plantilla incremental ya probada.

**Compras son cabeceras de recepciones:** `vRecep` no aporta líneas, artículos, unidades ni importes. Esos campos se guardan a `NULL`, no son métricas de compra calculables hasta recibir la tabla de detalle. **Stock** utiliza `Articu.StockActual`, sin histórico de movimientos ni marca exacta de captura. **Artículos** no asigna CN/EAN en ausencia de columnas de origen. **Proveedores** excluye cuentas bancarias y datos personales ajenos al análisis. Más detalles en `docs/MAPEO_FARMATIC.md`.

El esquema PostgreSQL se amplía automáticamente con columnas nuevas cuando se importe cada entidad. La configuración existente, los ID de trabajos, las consultas personalizadas y el punto de sincronización de ventas se conservan. Los SELECT antiguos admiten `NULL` únicamente en los campos nuevos declarados, manteniendo estricta la validación del resto.

Antes de activar los trabajos, utilizar **Ver primeros 100 · periódica** para validar cada plantilla contra el SQL Server real, y contrastar el total de filas. Es recomendable probar primero `proveedores` y `articulos`, después `stock` y por último las cabeceras de `compras`.

## v0.10 · Incremental de recepciones basado en Fecha

- La vista Farmatic `dbo.vRecep` contiene `Fecha` y `Hora` por separado; **no existe el campo `FechaHora`**. El campo `Hora` sigue siendo informativo (`hora_recepcion`) hasta verificar su tipo real.
- La nueva plantilla incremental de `compras` (cabeceras de recepciones) utiliza parámetros `@desde` y `@hasta` sobre `r.Fecha`. Solo lee días locales completos: `r.Fecha >= CONVERT(date, @desde) AND r.Fecha < CONVERT(date, @hasta)`. La plantilla de carga completa sigue sin filtros.
- Al crear una nueva fuente de compras Farmatic recomienda **incremental diario**, con **7 días de relectura**. El panel adapta el SELECT al cambiar de modo de carga sin sobrescribir consultas personalizadas.
- Compatibilidad v0.9: si un trabajo de recepciones existente estaba en modo incremental pero se había guardado exactamente el SELECT completo de la plantilla estándar, se sustituye en memoria por la versión con parámetros antes de ejecutar. No cambia modos, IDs, historiales ni cursores confirmados; la configuración se guarda en la próxima actualización del estado. Los SELECT personalizados no se modifican automáticamente.
- Los SQL personalizados que mencionan `FechaHora` en un incremental de `vRecep` muestran un error explicativo en lugar de un fallo SQL ambiguo. No impiden iniciar el servicio.
- Esta es una **aproximación basada en fecha comercial**, no garantía de importación de recepciones dadas de alta con fechas anteriores al solapamiento. Para eliminar cualquier riesgo de omisiones es necesario conocer un campo de inserción técnico o complementar con cargas completas de reconciliación.
- Copia del SQL: [Plantilla incremental de recepciones](docs/FARMATIC_RECEPCIONES_INCREMENTAL.sql).

## v0.11 · Recepciones Farmatic de distintas versiones (EUR, ABA y demás)

La vista `dbo.vRecep` no tiene un esquema idéntico en todas las farmacias. En el origen EUR y otras farmacias se confirmó que falta `Descuento2`; en la vista que se facilitó inicialmente estaba presente.

- Antes de consultar **recepciones** por la plantilla estándar (tanto vista previa como importación), el conector abre la conexión SQL Server central y consulta solo el **esquema** de `vRecep` mediante `SELECT TOP (0) *` (sin leer registros).
- Si la vista devuelve `Descuento2`, el campo se importa como `descuento_recepcion`.
- Si la columna **no existe**, se utiliza `CAST(NULL AS decimal(18,4)) AS descuento_recepcion`: queda `NULL`, nunca un cero inventado, y los SELECT estándar no fallan. Solo se modifica la expresión de la plantilla conocida; no se reescribe SQL personalizado arbitrario.
- `Hora` ha sido confirmado con valores de fecha y hora completa, por ejemplo `2007-11-05 09:54:57.197`. Además del campo existente `hora_recepcion` de texto, se incorpora `fecha_hora_recepcion` de tipo timestamp. La tabla PostgreSQL amplía este campo aditivamente en la próxima importación.
- El incremental de vRecep sigue filtrando `Fecha` por días completos, con recomendación diaria y 7 días de solapamiento. **No** cambiamos automáticamente el cursor a `Hora` ni al identificador `IdRecepcion` porque todavía no se ha demostrado que representen una alta técnica siempre creciente y sin registros tardíos.
- Las configuraciones, IDs, Linked Servers, cursores y cargas finalizadas permanecen intactos. Una ejecución fallida por columna inexistente no avanza la marca de agua; vuelve a intentarse normalmente al actualizar el servicio.

Antes de instalar, terminar cargas activas y realizar copia de `%ProgramData%\FarmetricaSync`. Tras instalar, entrar en `/consultas`, seleccionar EUR / compras y pulsar **Ver primeros 100 · periódica**. Verificar `descuento_recepcion = NULL` cuando no existe la columna.

## v0.12 · Compras Farmatic homogéneas en todas las farmacias

**Contrato único:** los cinco orígenes Farmatic usan exactamente el mismo SELECT de `dbo.vRecep`, con los campos compartidos `IdRecepcion`, `Fecha`, `Hora`, `XProv_IdProveedor`, `XCPro_IdCondicion`, `XVend_IdVendedor`, `Actualizado`, `Demorada`, `FIS_NOMBRE`, `Descripcion`, `NPedido` e `IdAlbaran`. Se han excluido `Descuento2`, `Ejercicio`, `Mes` y `NOMBRE` (redundantes o no comunes). Los campos de línea de compra permanecen `NULL` porque `vRecep` es de cabeceras.

**Sin excepciones por farmacia:** eliminada la lógica de descubrimiento y sustitución de `Descuento2` según el origen. `descuento_recepcion` sale del contrato PostgreSQL y de los SELECT; no se calcularán valores artificiales.

**Trabajos existentes (ABA, BUE, EUR y restantes):** en **Consultas SQL** hay un botón **«Actualizar desde esquema»** al editar cada trabajo de compras Farmatic, y un botón para **actualizar y guardar todos los orígenes de compras de una vez**. Sobrescribe ambos SELECT de compras con la plantilla común para el modo actual (incremental o snapshot). Conserva IDs, contraseñas, conexiones, configuración de periodicidad, historial y cursores; no exige recrear los cinco orígenes. Se pide confirmación porque sustituye SQL personalizado.

**Esquema de PostgreSQL:** tras copia de seguridad, pulsar **«Actualizar tabla compras en PostgreSQL»**. Esta migración independiente añade `vendedor_id`, `recepcion_actualizada`, `recepcion_demorada` y demás columnas comunes pendientes, y elimina exclusivamente `descuento_recepcion` con `DROP COLUMN IF EXISTS` **sin CASCADE**. Es una operación destructiva respecto de los valores antiguos de dicha columna, pero no elimina filas ni tablas completas. La migración requiere permiso ALTER; no se ejecuta automáticamente al arrancar ni dentro de transacciones largas de sincronización. Alternativa para el DBA: `docs/MIGRAR_COMPRAS_ESQUEMA_COMUN.sql`.

**Recuperación:** botón **«Relanzar compras fallidas»**; reencola solo trabajos de compras que quedaron con error. Respeta la carga inicial completa obligatoria cuando no se había completado; un trabajo correcto como ABA no vuelve a ejecutarse por esta acción. **No instalar durante cargas en curso**.

**Integridad:** el incremental de `vRecep` sigue filtrando `Fecha` con días completos, con periodicidad recomendada diaria y solapamiento de siete días. `Fecha` no es un cursor técnico fiable de inserción; movimientos introducidos tarde con fechas anteriores pueden perderse. Reconciliar periódicamente por carga completa hasta disponer de un campo de alta real. La eliminación del descuento no subsana esta limitación.

La migración de SQL y los controles se han probado por compilación automatizada, pero no se ha ejecutado contra el PostgreSQL Contabo real ni contra las cinco vistas Farmatic remotas. Probar las vistas previas de las cinco farmacias y contrastar recuentos antes de dejarlas programadas.

## v0.13 · Stock integrado en artículos (sin entidad independiente)

- Se retira la entidad `stock` de las plantillas Farmatic y del catálogo inicial. Las cuatro entidades canónicas quedan **ventas, compras, articulos, proveedores**.
- El SELECT de `dbo.Articu` ahora incluye `StockActual → stock_actual`, `StockMinimo → stock_minimo`, `StockMaximo → stock_maximo`, `LoteOptimo → lote_optimo`, además de los campos de catálogo. Las existencias son la foto actual y deben sincronizarse por **snapshot** para recoger modificaciones.
- La actualización retira del planificador los trabajos heredados de stock, sus checkpoints ya inútiles y la entidad retirada. **No borra los historiales de ejecuciones anteriores** ni la tabla PostgreSQL `stock` automáticamente. El cambio se guarda en la configuración local.
- Los trabajos existentes de artículos que utilicen exactamente la antigua plantilla de Farmatic se amplían automáticamente para incluir las cuatro columnas, preservando ID, periodicidad y estados. No se sobreescribe SQL personalizado. Para consultas personalizadas se proporciona **Actualizar desde esquema** en el editor de artículos y una opción para **actualizar todos los SELECT de artículos**, después de confirmación.
- PostgreSQL añade las cuatro columnas a `farmetrica.articulos` en la siguiente carga. La carga completa de artículos incorporará los valores y el usuario podrá verificarlos.
- **Retirar tabla stock antigua de PostgreSQL** en *Entidades de datos* es una operación separada y explícita, previa copia de seguridad. El servidor compara por farmacia e identificador cada fila existente en `stock` con `articulos` y comprueba `stock_actual, stock_minimo, stock_maximo, lote_optimo`. Si falta una fila o difieren valores, **no se elimina nada**; ejecuta primero las cargas completas de artículos necesarias. El borrado se hace con `DROP TABLE ... RESTRICT`, sin `CASCADE`.
- No volver a crear manualmente una entidad independiente llamada `stock`. Si se necesita el histórico de existencias en una evolución futura, utilizar una entidad claramente diferente para snapshots temporales o movimientos de inventario; `articulos.stock_actual` solo representa el estado presente.

Secuencia recomendada: actualizar Farmétrica Sync, revisar los trabajos de artículos, pulsar **Actualizar desde esquema** si alguna consulta es personalizada, completar las cargas de artículos de las cinco farmacias, verificar PostgreSQL y retirar la tabla antigua de stock con el botón protegido.

## v0.14 · Progreso en vivo durante lecturas Farmatic y diagnóstico de cortes de stream

La versión v0.13 podía mostrar `0 lotes` hasta terminar el primer batch (normalmente 5.000 filas) **y la pantalla Resumen no se actualizaba automáticamente**. Esto podía interpretarse como un proceso colgado incluso cuando Farmatic seguía leyendo registros.

- La lectura SQL Server comunica las **filas ya recibidas** al sincronizador tras la primera y cada 250 filas, y al finalizar la lectura. Este contador es provisional hasta el `COMMIT` PostgreSQL. El número de **lotes completados** solo aumenta cuando el lote se ha importado, reconciliado y vaciado en PostgreSQL.
- Las pantallas **Resumen e Historial** se actualizan automáticamente cada tres segundos mientras estén visibles. No hace falta refrescar manualmente. No se actualizan automáticamente formularios de edición.
- La vista de ejecuciones informa de la fase y **última actividad**; si no hay avance comunicado en dos minutos, lo indica como aviso, sin afirmar que el proceso haya muerto.
- Los errores `Exception while reading from stream` se registran con la **etapa de ejecución y cadena de excepciones internas**, para diferenciar cortes PostgreSQL/SSH de otros problemas de SQL Server. Las cadenas con `Password=`/`Pwd=` se ocultan. El punto incremental nunca se adelanta ante un fallo.
- Si fallan lotes después de haber leído registros, el historial conserva el **número de filas recibidas y lotes que alcanzó a preparar**, señalados como **provisionales y no confirmados**. El dato no representa filas importadas con éxito: la transacción se revierte.
- Ningún error se reintenta a mitad de la transacción; la siguiente ejecución planificada reanuda desde el último cursor confirmado. No modificar trabajos ni conexiones de las farmacias durante cargas en curso.

Diagnóstico recomendado en la propia instalación si persiste: revisar **fase**, **última actividad**, **mensaje interno**, versión `/api/bootstrap-status`, y probar SSH/PostgreSQL desde el panel. La prueba local Windows/CI no reproduce por sí misma las condiciones reales de red del cliente.

## v0.15 · Panel y web responsivos bajo carga de sincronización

Se corrigen dos familias distintas de cuellos de botella:

1. **Servicio Windows y panel local** (`http://127.0.0.1:5080`): la lectura de configuración utiliza snapshots publicados de forma atómica, sin tomar el bloqueo que serializa o escribe el historial. El login verifica la contraseña fuera del cierre exclusivo, el panel evita acumular refrescos concurrentes y aplica tiempos de espera a las peticiones cortas. `GET /api/ping` no depende de PostgreSQL ni de la autenticación y permite comprobar la disponibilidad del servicio. Las cookies continúan protegidas con claves DPAPI persistidas en `%ProgramData%\FarmetricaSync\keys`; las sesiones de 12 horas pueden caducar normalmente y se solicitará nueva autenticación.
2. **PostgreSQL compartido con la web**: la preparación de esquema se realiza en transacciones CORTAS, únicamente si hacen falta columnas, con `lock_timeout=5s` en el DDL. Las cargas completas crean tablas temporales privadas y acumulan los lotes *sin abrir la transacción definitiva*. La transacción de la tabla de negocio empieza al terminar de recibir los lotes y aplica de manera atómica los cambios, con límite de espera por bloqueos. Los incrementales conservan su semántica transaccional de solo altas. Si una carga se interrumpe antes del COMMIT final, la tabla visible permanece intacta y su punto incremental no avanza.

**Web principal:** en el mismo repositorio se ha corregido el login React/Supabase Auth, que antes mostraba "Credenciales incorrectas" incluso ante problemas de conexión y esperaba la auditoría para redirigir. Las rutas públicas evitan el refresco de cookie en el middleware; las rutas protegidas siguen verificando autorización. El pool PostgreSQL de reportes limita las esperas por locks a 5 s y las consultas a 60 s. Debe desplegarse también la web para que estas mejoras estén activas, además de instalar v0.15 de Windows.

**Diagnóstico:** `(Invoke-RestMethod "http://127.0.0.1:5080/api/ping").version` confirma si Kestrel responde independientemente de la base de datos, mientras `/api/bootstrap-status` muestra el estado de la configuración. Ver también `docs/DIAGNOSTICO_BLOQUEOS_WEB.md` para identificar bloqueos reales en Contabo sin compartir contraseñas.

**Límites:** esto elimina la espera del panel tras el candado del historial y reduce el alcance de los locks de esquema y las transacciones largas. No garantiza latencia nula si PostgreSQL está saturado de CPU, disco o red durante la publicación final. No se ha ejecutado contra las cinco farmacias ni el Contabo real; primero comprobar ventanas y tiempos reales después de actualizar.


### Protección de acceso al panel Windows

El servicio **rechaza al arrancar** direcciones de escucha que no sean
`localhost`, `127.0.0.1` o `::1`, incluso si alguien cambia `Urls` en
la configuración. No publiques el puerto 5080 ni abras una regla de
entrada en el cortafuegos. Para administración remota, utiliza un túnel
SSH con salida local. Contraseñas, claves privadas y cursores se guardan
únicamente en `%ProgramData%\\FarmetricaSync` (permisos restringidos
por el instalador); **nunca** los subas a GitHub.

El repositorio `FM` es público: el código del sincronizador también lo
será, pero sus secretos y conexiones reales no deben estar en el código.
La protección de la rama principal (revisiones y pruebas obligatorias)
requiere configurarla en los ajustes de GitHub si está disponible.
