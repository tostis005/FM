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

La matriz de empleados consulta las entidades `categorias` y `articulos_categorias` del esquema del cliente, asociadas por farmacia e identificador de origen. Incluye categorías directamente asignadas y sus ancestros (sin duplicar ventas dentro de cada nombre de categoría). No debe sumarse la matriz porque un artículo puede pertenecer a varias columnas. El total general sigue siendo el del documento, sin expansión de categorías. La clasificación usa la fotografía actual del maestro, no una clasificación histórica a fecha de venta.

Usa el histórico independiente `fm_employee_categories_months_v1` con la misma cobertura por farmacia, mes y día. Se rellena a demanda y no reutiliza cierres de familias. El período abierto caduca a los 10 minutos y los cerrados a las 72 horas. Cambiar la clasificación de artículos puede requerir esperar al siguiente refresco del cierre. Los clientes sin las tablas importadas reciben un mensaje en la matriz sin bloquear el resto del informe.
