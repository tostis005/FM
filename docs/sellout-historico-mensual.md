# Sell Out — histórico mensual persistente

Desde la versión v4 se consolidan **48 meses cerrados**, por cliente, farmacia/código de establecimiento, mes y artículo ERP, incluyendo una fila de total por farmacia/mes. Los importes se obtienen con las mismas reglas de Sell Out (PVP sin descuento, PVP con descuento, neto Farmatic, unidades y compras externas). Las marcas y laboratorios se resuelven con el catálogo al consultar, no se congelan en el histórico.

- `fm_sellout_history_v4`: datos numéricos persistentes (tablas PostgreSQL con WAL) en el esquema del cliente.
- `fm_sellout_months_v4`: cobertura por mes, conjunto de farmacias e instante de reconstrucción. Se publica en la misma transacción que los datos. Un mes sin movimientos se marca como completo; si no hay cobertura se consulta el origen.
- Durante el arranque se usa v3 si todavía es válida, y para los huecos o meses parciales se usa el origen. El mes abierto y los días actuales conservan su mecanismo existente. No se eliminan las tablas v3.
- El servicio se ejecuta en segundo plano, con hasta cuatro meses por cliente por ciclo. Durante la inicialización continúa a los diez segundos si se publicó algún cierre; tras un fallo sin progreso reintenta a los dos minutos. Una vez completa la cobertura vuelve a los ciclos cada 30 minutos. Prioriza meses sin respaldo y copia los cierres v3 todavía válidos a v4 conservando su fecha de cálculo. Refresca el último cierre cada tres horas, el anterior cada doce y el resto mediante rotación de 48 horas (rectificaciones de origen y cambios en clasificación de proveedores). Comprueba de nuevo la cobertura al cambiar las farmacias. Si un proceso falla los otros meses no se pierden; después de 72 horas sin renovar, el lector vuelve al origen.
- En el primer despliegue la carga completa requiere varios ciclos (minutos en condiciones normales); no se bloquea el informe hasta terminar. La frecuencia es orientativa: depende de la duración de la consulta, número de clientes y bloqueos. No hay todavía invalidación puntual por evento del sincronizador.
- Los lotes de consulta anuales quedan alineados a meses completos para no dividir cierres. La interfaz carga los indicadores antes de consultar el ranking de productos. Los rangos personalizados más antiguos siguen funcionando por consulta directa.

## Comprobación operativa de solo lectura

Tras el despliegue, en el esquema de datos de cada cliente:

```sql
SELECT tenant, count(*) AS meses,
       min(mon) AS primer_mes, max(mon) AS ultimo_mes,
       min(built) AS cierre_mas_antiguo, max(built) AS ultimo_refresco
FROM fm_sellout_months_v4
GROUP BY tenant;
```

Deben aparecer 48 meses por cliente cuando termine el calentamiento. Los mensajes `SO_MONTH` permiten comprobar las publicaciones y fallos. Medir el mismo rango de tres años y las mismas farmacias antes/después; reconciliar el resumen, ranking y filtros con la consulta directa. El rendimiento real depende del volumen de los productos seleccionados y de la cobertura. No subir tiempos de espera como sustituto de la consolidación.
