const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');

const reportes = readFileSync(join(__dirname, '../../docs/aws/reportes.sql'), 'utf8')
  .split(';').map(sql => sql.trim()).filter(Boolean);

test('Reportes de Athena con datos ficticios y claves de menús repetidas entre datasets', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());

  // El catálogo es una SQLite en memoria. Athena y su SerDe se verifican en AWS.
  db.exec(`
    ATTACH DATABASE ':memory:' AS unifood_analytics_db;
    CREATE TABLE unifood_analytics_db.estudiantes (dataset_id TEXT, id INTEGER, universidad TEXT);
    CREATE TABLE unifood_analytics_db.validaciones (
      dataset_id TEXT, event_id TEXT, id INTEGER, estudiante_id INTEGER, estado TEXT, event_at TEXT
    );
    CREATE TABLE unifood_analytics_db.menus (
      dataset_id TEXT, id INTEGER, nombre TEXT, precio REAL, cupos INTEGER, fecha TEXT, tipo_snapshot TEXT
    );
    CREATE TABLE unifood_analytics_db.pedidos (
      dataset_id TEXT, id INTEGER, estudiante_id INTEGER, menu_id INTEGER, estado TEXT, created_at TEXT
    );

    INSERT INTO unifood_analytics_db.estudiantes VALUES
      ('prueba-a', 1, 'Universidad A'), ('prueba-b', 1, 'Universidad B');
    INSERT INTO unifood_analytics_db.validaciones VALUES
      ('prueba-a', '00000000-0000-4000-8000-000000000001', 1, 1, 'APROBADO', '2026-11-29T14:00:00Z'),
      ('prueba-a', '00000000-0000-4000-8000-000000000002', 1, 1, 'RECHAZADO', '2026-11-29T15:00:00Z'),
      ('prueba-b', '00000000-0000-4000-8000-000000000003', 1, 1, 'APROBADO', '2026-11-29T14:00:00Z');
    INSERT INTO unifood_analytics_db.menus VALUES
      ('prueba-a', 1, 'Menú A', 10.5, 5, '2026-11-29', 'alta'),
      ('prueba-a', 1, 'Menú A al cierre', 11, 4, '2026-11-29', 'cierre'),
      ('prueba-a', 2, 'Menú histórico', 6, 2, '2026-11-29', 'cierre'),
      ('prueba-b', 1, 'Menú B', 90, 8, '2026-11-29', 'alta'),
      ('prueba-b', 2, 'Menú B2', 75, 7, '2026-11-29', 'alta'),
      ('prueba-b', 3, 'Menú B3', 50, 5, '2026-11-29', 'alta');
    INSERT INTO unifood_analytics_db.pedidos VALUES
      ('prueba-a', 1, 1, 1, 'ENTREGADO', '2026-11-29T16:00:00Z'),
      ('prueba-a', 2, 1, 2, 'ENTREGADO', NULL),
      ('prueba-a', 3, 1, 3, 'ENTREGADO', NULL),
      ('prueba-a', 4, 1, 1, 'LISTO', NULL),
      ('prueba-a', 5, 1, 4, 'PENDIENTE', NULL),
      ('prueba-b', 1, 1, 1, 'ENTREGADO', NULL);
  `);

  const consultar = dataset => reportes.map(sql => db.prepare(sql.replaceAll('__DATASET_ID__', dataset))
    .all().map(row => ({ ...row })));

  assert.deepEqual(consultar('prueba-a'), [
    [
      { tabla: 'estudiantes', filas: 1 }, { tabla: 'menus', filas: 3 },
      { tabla: 'pedidos', filas: 3 }, { tabla: 'validaciones', filas: 2 }
    ],
    [
      { menu_id: 1, nombre: 'Menú A', pedidos_entregados: 1, ingresos_estimados: 10.5 },
      { menu_id: 2, nombre: 'Menú histórico', pedidos_entregados: 1, ingresos_estimados: 6 }
    ],
    [{ aprobadas: 1, rechazadas: 1, total_decisiones: 2, porcentaje_aprobacion: 50 }],
    [{ menu_id: 1, cupos_alta: 5, cupos_cierre: 4, cupos_consumidos: 1 }],
    [{ pedido_id: 3, menu_id: 3, created_at: null }]
  ]);

  const [, rankingB, , cuposB, huerfanosB] = consultar('prueba-b');
  assert.deepEqual(rankingB, [{ menu_id: 1, nombre: 'Menú B', pedidos_entregados: 1, ingresos_estimados: 90 }]);
  assert.deepEqual(cuposB, []);
  assert.deepEqual(huerfanosB, []);

  const [, , decisionesVacias] = consultar('prueba-vacia');
  assert.deepEqual(decisionesVacias, [{ aprobadas: 0, rechazadas: 0, total_decisiones: 0, porcentaje_aprobacion: null }]);
});
