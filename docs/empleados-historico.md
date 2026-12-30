# Rendimiento de empleados: cierres reutilizables

- La vista muestra primero el resumen mensual sin el maestro de familias. El detalle por categorías y el año anterior se solicitan posteriormente, sin bloquear los indicadores.
- El servicio usa `fm_employee_months_v1` en el esquema de cada cliente. Cada fila representa una farmacia y un mes, con cobertura hasta `last_day`, datos diarios y totales mensuales (separados de las categorías). También se publica cobertura de las farmacias sin movimientos.
- La misma consulta de PVP descontado y documento completo se reutiliza tanto para la lectura directa como para el cierre. Si falta PVP no se convierte en cero. No sumar tickets de categorías para obtener el total.
- El mes abierto se reutiliza hasta 10 minutos y se intenta refrescar cada 4-5 minutos. Los 48 meses cerrados se renuevan en rotación; la cobertura de más de 72 horas se vuelve a consultar al origen. Los cambios en familias históricas se reflejan al reconstruir.
- El precalentado comienza 45 segundos después del arranque y procesa un mes por cliente y ciclo. Los huecos y fechas fuera de cobertura consultan directamente el origen, sin inventar datos. Una lectura detallada puede publicar cierres en el momento. Los rangos parciales utilizan únicamente los días dentro del filtro.
- No hay migración manual: se crea la tabla si falta. Si el almacén de caché no está disponible, la lectura directa permanece operativa.

Comprobación de sólo lectura en el esquema del cliente:

```sql
SELECT tenant, mon, count(*) AS farmacias, min(last_day) AS cobertura,
       min(built) AS cierre_mas_antiguo
FROM fm_employee_months_v1
GROUP BY tenant, mon
ORDER BY mon DESC;
```

Medir en producción el mismo filtro antes/después, distinguiendo el resumen, las categorías y la comparación del año anterior. El primer recorrido puede tardar mientras se generan los cierres; no se ha medido todavía una duración real.

## Matriz de categorías Farmatic

La matriz de empleados consulta las entidades `categorias` y `articulos_categorias` del esquema del cliente, asociadas por farmacia e identificador de origen. Sólo incluye categorías cuyo `categoria_padre_id = '1'`. Las ventas de sus descendientes se atribuyen a la categoría principal, sin duplicarlas dentro de cada nombre. Los demás niveles no se devuelven al informe. El catálogo se consulta directamente al maestro en cada petición y es independiente de los movimientos y de la caché: muestra también categorías sin artículos o ventas. Si dos categorías de una misma farmacia tienen el mismo nombre se distingue cada ID; si falta el nombre se identifica por ID. Cero indica ausencia de ventas vinculadas y el guion indica importe desconocido o categoría no disponible en esa farmacia. No debe sumarse la matriz porque un artículo puede pertenecer a varias columnas. El total general sigue siendo el del documento, sin expansión de categorías. La clasificación usa la fotografía actual del maestro, no una clasificación histórica a fecha de venta.

Usa el histórico independiente `fm_employee_categories_months_v3` con la misma cobertura por farmacia, mes y día. Se rellena a demanda y no reutiliza cierres de familias. El período abierto caduca a los 10 minutos y los cerrados a las 72 horas. Cambiar la clasificación de artículos puede requerir esperar al siguiente refresco del cierre. Los clientes sin las tablas importadas reciben un mensaje en la matriz sin bloquear el resto del informe.

## Comparativas y exportación del informe de empleados

- La tabla general compara PVP con descuento, operaciones y ticket medio contra el mismo intervalo del año anterior (medias ponderadas). «Con actividad actual» significa vendedor con movimientos del período; no equivale a empleado en alta laboral.
- El identificador del vendedor sigue siendo farmacia + código ERP. No se consolidan códigos de distintas farmacias sin una correspondencia común.
- El servidor limita las categorías a las que tienen padre 1; todas se muestran por defecto y «Todas» restaura únicamente ese conjunto. Los nombres del Excel sólo determinan el orden preferente, no la inclusión. La matriz, el crecimiento global y la ficha individual reutilizan las consultas de categorías y su histórico. El detalle por familias se solicita sólo cuando el usuario lo elige.
- La exportación de página sigue el control común de Farmétrica (imprimir, PDF, PNG). Las tablas exportan todos los resultados filtrados a CSV/Excel, la matriz conserva el color de los tres primeros puestos en Excel y el gráfico exporta datos o imagen. 
- La distinción de sociedades del Excel requiere validar los códigos de empresa de Farmatic; no se infiere un nombre de sociedad. Los datos laborales y objetivos/plus no están definidos en las fuentes analíticas utilizadas.
