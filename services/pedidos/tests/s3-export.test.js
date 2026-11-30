const test = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const defaultDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pedidos-import-'));
process.env.DB_PATH = path.join(defaultDbDir, 'import.sqlite');
const defaultApp = require('../index');
const { createS3Exporter, exportDeliveredOrders, normalizeCreatedAt, readConfig } = require('../src/s3Exporter');

const S3_CONFIG = {
  enabled: true,
  bucket: 'unifood-test-bucket',
  datasetId: 'dataset-test',
  region: 'us-east-1'
};

function createFakeS3({ reject = false } = {}) {
  const requests = [];
  class PutObjectCommandFake {
    constructor(input) {
      this.input = input;
    }
  }
  const client = {
    async send(command, options) {
      requests.push({ input: command.input, options });
      if (reject) throw new Error('simulated S3 failure');
    }
  };
  return {
    requests,
    exporter: createS3Exporter({
      config: S3_CONFIG,
      client,
      PutObjectCommand: PutObjectCommandFake
    })
  };
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
  });
}

function close(db) {
  return new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
}

let app;
let db;
let server;
let fakeS3;
let baseUrl;

test.beforeEach(async () => {
  db = new sqlite3.Database(':memory:');
  fakeS3 = createFakeS3();
  app = defaultApp.createApp({ database: db, exporter: fakeS3.exporter });
  await app.ready;
  await run(db, `
    INSERT INTO pedidos (id, estudianteId, menuId, estado, created_at) VALUES
    (1, 101, 501, 'LISTO', '2025-10-31 09:15:30'),
    (2, 102, 502, 'PENDIENTE', '2025-10-31 09:15:30'),
    (3, 103, 503, 'LISTO', '2025-02-30 10:00:00'),
    (4, 104, 504, 'LISTO', NULL)
  `);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (app) await app.closeDb();
  server = null;
  app = null;
  db = null;
});

test('normaliza timestamps SQLite sin zona como UTC y conserva null', () => {
  assert.equal(normalizeCreatedAt('2025-10-31 09:15:30'), '2025-10-31T09:15:30.000Z');
  assert.equal(normalizeCreatedAt('2025-10-31T09:15:30.125'), '2025-10-31T09:15:30.125Z');
  assert.equal(normalizeCreatedAt('2025-10-31T11:15:30+02:00'), '2025-10-31T09:15:30.000Z');
  assert.equal(normalizeCreatedAt(null), null);
  assert.throws(() => normalizeCreatedAt('2025-02-30 10:00:00'), /created_at inválido/);
});

test('exporta solo la transición ganadora a ENTREGADO y proyecta los campos del contrato', async () => {
  const response = await fetch(`${baseUrl}/pedidos/1`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'ENTREGADO' })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: 1, estado: 'ENTREGADO' });
  assert.equal(fakeS3.requests.length, 1);
  const request = fakeS3.requests[0];
  assert.equal(request.input.Bucket, S3_CONFIG.bucket);
  assert.equal(request.input.Key, 'pedidos/dataset-test/1.json');
  assert.equal(request.input.ContentType, 'application/json');
  assert.ok(request.input.Body.endsWith('\n'));
  assert.deepEqual(JSON.parse(request.input.Body), {
    dataset_id: 'dataset-test',
    id: 1,
    estudiante_id: 101,
    menu_id: 501,
    estado: 'ENTREGADO',
    created_at: '2025-10-31T09:15:30.000Z'
  });
  assert.ok(request.options.abortSignal instanceof AbortSignal);
  assert.equal((await get(db, 'SELECT estado FROM pedidos WHERE id = 1')).estado, 'ENTREGADO');
});

test('no exporta al pasar a LISTO y no duplica intentos repetidos', async () => {
  const listo = await fetch(`${baseUrl}/pedidos/2`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'LISTO' })
  });
  assert.equal(listo.status, 200);
  assert.equal(fakeS3.requests.length, 0);

  const entregado = await fetch(`${baseUrl}/pedidos/2`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'ENTREGADO' })
  });
  assert.equal(entregado.status, 200);
  assert.deepEqual(await entregado.json(), { id: 2, estado: 'ENTREGADO' });

  const repetido = await fetch(`${baseUrl}/pedidos/2`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'ENTREGADO' })
  });
  assert.equal(repetido.status, 400);
  assert.equal(fakeS3.requests.length, 1);
});

test('dos entregas concurrentes producen como máximo una exportación', async () => {
  await run(db, "UPDATE pedidos SET estado = 'LISTO' WHERE id = 4");
  const requests = await Promise.all(Array.from({ length: 2 }, () => fetch(`${baseUrl}/pedidos/4`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'ENTREGADO' })
  })));

  assert.equal(requests.filter((response) => response.status === 200).length, 1);
  assert.ok(requests.every((response) => [200, 400, 409].includes(response.status)));
  assert.equal(fakeS3.requests.length, 1);
  assert.equal(JSON.parse(fakeS3.requests[0].input.Body).created_at, null);
});

test('un error de S3 deja persistida la entrega y conserva la respuesta HTTP', async () => {
  fakeS3 = createFakeS3({ reject: true });
  await app.closeDb();
  db = new sqlite3.Database(':memory:');
  app = defaultApp.createApp({ database: db, exporter: fakeS3.exporter });
  await app.ready;
  await run(db, "INSERT INTO pedidos (id, estudianteId, menuId, estado, created_at) VALUES (1, 101, 501, 'LISTO', '2025-10-31 09:15:30')");
  await new Promise((resolve) => server.close(resolve));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const response = await fetch(`${baseUrl}/pedidos/1`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'ENTREGADO' })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: 1, estado: 'ENTREGADO' });
  assert.equal((await get(db, 'SELECT estado FROM pedidos WHERE id = 1')).estado, 'ENTREGADO');
});

test('no exporta una fila con fecha inválida y conserva la respuesta de entrega', async () => {
  const response = await fetch(`${baseUrl}/pedidos/3`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ estado: 'ENTREGADO' })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: 3, estado: 'ENTREGADO' });
  assert.equal(fakeS3.requests.length, 0);
  assert.equal((await get(db, 'SELECT estado FROM pedidos WHERE id = 3')).estado, 'ENTREGADO');
});

test('el volcado histórico abre SQLite existente en lectura y reusa claves al repetirse', async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pedidos-history-'));
  const dbPath = path.join(dbDir, 'pedidos.sqlite');
  const historyDb = new sqlite3.Database(dbPath);
  await run(historyDb, `
    CREATE TABLE pedidos (
      id INTEGER PRIMARY KEY,
      estudianteId INTEGER,
      menuId INTEGER,
      estado TEXT,
      created_at TEXT
    )
  `);
  await run(historyDb, "INSERT INTO pedidos VALUES (1, 101, 501, 'ENTREGADO', '2025-10-31 09:15:30'), (2, 102, 502, 'LISTO', '2025-10-31 09:15:30')");
  await close(historyDb);

  const fake = createFakeS3();
  assert.deepEqual(await exportDeliveredOrders({ dbPath, exporter: fake.exporter }), { succeeded: 1, failed: 0 });
  assert.deepEqual(await exportDeliveredOrders({ dbPath, exporter: fake.exporter }), { succeeded: 1, failed: 0 });
  assert.equal(fake.requests.length, 2);
  assert.equal(fake.requests[0].input.Key, 'pedidos/dataset-test/1.json');
  assert.equal(fake.requests[1].input.Key, fake.requests[0].input.Key);
  assert.equal(fake.requests[1].input.Body, fake.requests[0].input.Body);
  assert.equal(fs.existsSync(path.join(dbDir, 'pedidos.sqlite-wal')), false);
});

test('la configuración desactivada no exige AWS y la activa exige bucket y dataset válidos', () => {
  assert.deepEqual(readConfig({}), { enabled: false });
  assert.throws(() => readConfig({ UNIFOOD_S3_ENABLED: 'true' }), /S3_BUCKET_NAME/);
  assert.throws(() => readConfig({
    UNIFOOD_S3_ENABLED: 'true', S3_BUCKET_NAME: 'fake', UNIFOOD_DATASET_ID: 'Bad_ID'
  }), /UNIFOOD_DATASET_ID/);
  assert.deepEqual(readConfig({
    UNIFOOD_S3_ENABLED: 'true', S3_BUCKET_NAME: 'fake', UNIFOOD_DATASET_ID: 'dataset-test'
  }), { enabled: true, bucket: 'fake', datasetId: 'dataset-test', region: 'us-east-1' });
});

test('el volcado falla sin crear SQLite cuando la ruta no existe', async () => {
  const missingPath = path.join(os.tmpdir(), `pedidos-missing-${Date.now()}.sqlite`);
  await assert.rejects(exportDeliveredOrders({ dbPath: missingPath, exporter: createFakeS3().exporter }), /base SQLite existente/);
  assert.equal(fs.existsSync(missingPath), false);
});

test.after(async () => {
  await defaultApp.ready;
  await defaultApp.closeDb();
  fs.rmSync(defaultDbDir, { recursive: true, force: true });
});
