-- Conteos por tabla
WITH parametros AS (SELECT '__DATASET_ID__' AS dataset_id)
SELECT 'estudiantes' AS tabla, COUNT(*) AS filas
FROM unifood_analytics_db.estudiantes
WHERE dataset_id = (SELECT dataset_id FROM parametros)
UNION ALL
SELECT 'validaciones', COUNT(*)
FROM unifood_analytics_db.validaciones
WHERE dataset_id = (SELECT dataset_id FROM parametros)
UNION ALL
SELECT 'menus', COUNT(*)
FROM unifood_analytics_db.menus
WHERE dataset_id = (SELECT dataset_id FROM parametros)
UNION ALL
SELECT 'pedidos', COUNT(*)
FROM unifood_analytics_db.pedidos
WHERE dataset_id = (SELECT dataset_id FROM parametros) AND estado = 'ENTREGADO'
ORDER BY tabla;

-- Ranking de menús e ingresos estimados por pedidos entregados
WITH menus_ordenados AS (
  SELECT dataset_id, id, nombre, precio,
    ROW_NUMBER() OVER (
      PARTITION BY dataset_id, id
      ORDER BY CASE tipo_snapshot WHEN 'alta' THEN 0 ELSE 1 END
    ) AS prioridad
  FROM unifood_analytics_db.menus
  WHERE tipo_snapshot IN ('alta', 'cierre')
)
SELECT m.id AS menu_id, m.nombre, COUNT(*) AS pedidos_entregados,
  SUM(m.precio) AS ingresos_estimados
FROM unifood_analytics_db.pedidos AS p
JOIN menus_ordenados AS m
  ON m.dataset_id = p.dataset_id AND m.id = p.menu_id AND m.prioridad = 1
WHERE p.dataset_id = '__DATASET_ID__' AND p.estado = 'ENTREGADO'
GROUP BY m.id, m.nombre
ORDER BY pedidos_entregados DESC, menu_id;

-- Decisiones por estado y porcentaje de aprobación por decisión
WITH decisiones AS (
  SELECT
    COUNT(CASE WHEN estado = 'APROBADO' THEN 1 END) AS aprobadas,
    COUNT(CASE WHEN estado = 'RECHAZADO' THEN 1 END) AS rechazadas
  FROM unifood_analytics_db.validaciones
  WHERE dataset_id = '__DATASET_ID__'
)
SELECT aprobadas, rechazadas, aprobadas + rechazadas AS total_decisiones,
  CAST(100 AS DOUBLE) * aprobadas / NULLIF(aprobadas + rechazadas, 0) AS porcentaje_aprobacion
FROM decisiones;

-- Diferencia de cupos entre alta y cierre
WITH fotos AS (
  SELECT id AS menu_id,
    MAX(CASE WHEN tipo_snapshot = 'alta' THEN cupos END) AS cupos_alta,
    MAX(CASE WHEN tipo_snapshot = 'cierre' THEN cupos END) AS cupos_cierre
  FROM unifood_analytics_db.menus
  WHERE dataset_id = '__DATASET_ID__' AND tipo_snapshot IN ('alta', 'cierre')
  GROUP BY id
)
SELECT menu_id, cupos_alta, cupos_cierre, cupos_alta - cupos_cierre AS cupos_consumidos
FROM fotos
WHERE cupos_alta IS NOT NULL AND cupos_cierre IS NOT NULL
ORDER BY menu_id;

-- Pedidos entregados sin foto de menú de su dataset
SELECT p.id AS pedido_id, p.menu_id, p.created_at
FROM unifood_analytics_db.pedidos AS p
LEFT JOIN unifood_analytics_db.menus AS m
  ON m.dataset_id = p.dataset_id AND m.id = p.menu_id
  AND m.tipo_snapshot IN ('alta', 'cierre')
WHERE p.dataset_id = '__DATASET_ID__' AND p.estado = 'ENTREGADO'
  AND m.id IS NULL
ORDER BY pedido_id;
