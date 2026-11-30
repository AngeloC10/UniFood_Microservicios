const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unifood-menus-s3-'));
const tempDbPath = path.join(tempDir, 'menus.sqlite');
process.env.DB_PATH = tempDbPath;

const db = require('../src/db');
const app = require('../src/app');
const { createS3Exporter } = require('../src/s3Exporter');
const { runExportCierre } = require('../src/exportCierre');

describe('Exportación S3 y CLI de Cierre - Microservicio Menús', () => {
  let server;
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(() => {
    if (server) server.close();
    if (db.open) db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    db.exec(`DELETE FROM menus; DELETE FROM sqlite_sequence WHERE name='menus';`);
  });

  test('alta y cierre usan claves estables distintas, conservan precio numérico y reflejan reservas/devoluciones', async () => {
    const sentCommands = [];
    const fakeClient = {
      send: async (cmd) => {
        sentCommands.push(cmd.input);
        return {};
      }
    };

    const env = {
      UNIFOOD_S3_ENABLED: 'true',
      S3_BUCKET_NAME: 'unifood-test-bucket',
      UNIFOOD_DATASET_ID: 'ds-cusco-01',
      AWS_REGION: 'us-east-1'
    };

    const exporter = createS3Exporter({ env, client: fakeClient });
    app.setS3Exporter(exporter);

    const createRes = await fetch(`${baseUrl}/menus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombre: 'Lomo Saltado',
        descripcion: 'Entrada y segundo',
        precio: 12.5,
        cupos: 10,
        fecha: '2026-11-30'
      })
    });

    assert.strictEqual(createRes.status, 201);
    const createdBody = await createRes.json();
    assert.deepStrictEqual(createdBody, { id: 1 });
    assert.strictEqual(sentCommands.length, 1);

    const altaCmd = sentCommands[0];
    assert.strictEqual(altaCmd.Key, 'menus/ds-cusco-01/1-alta.json');
    assert.strictEqual(altaCmd.ContentType, 'application/json');
    assert.ok(altaCmd.Body.endsWith('\n'));

    const altaPayload = JSON.parse(altaCmd.Body.trim());
    assert.deepStrictEqual(altaPayload, {
      dataset_id: 'ds-cusco-01',
      id: 1,
      nombre: 'Lomo Saltado',
      precio: 12.5,
      cupos: 10,
      fecha: '2026-11-30',
      tipo_snapshot: 'alta'
    });
    assert.strictEqual(typeof altaPayload.precio, 'number');

    // 3 reservas y 1 devolución -> quedan 8 cupos
    await fetch(`${baseUrl}/menus/1/reservar-cupo`, { method: 'POST' });
    await fetch(`${baseUrl}/menus/1/reservar-cupo`, { method: 'POST' });
    await fetch(`${baseUrl}/menus/1/reservar-cupo`, { method: 'POST' });
    await fetch(`${baseUrl}/menus/1/devolver-cupo`, { method: 'POST' });
    assert.strictEqual(sentCommands.length, 1);

    const summary = await runExportCierre({
      fecha: '2026-11-30',
      dbPath: tempDbPath,
      env,
      s3Exporter: exporter
    });

    assert.deepStrictEqual(summary, { total: 1, success: 1, failed: 0 });
    assert.strictEqual(sentCommands.length, 2);

    const cierreCmd = sentCommands[1];
    assert.strictEqual(cierreCmd.Key, 'menus/ds-cusco-01/1-cierre.json');
    assert.notStrictEqual(altaCmd.Key, cierreCmd.Key);

    const cierrePayload = JSON.parse(cierreCmd.Body.trim());
    assert.deepStrictEqual(cierrePayload, {
      dataset_id: 'ds-cusco-01',
      id: 1,
      nombre: 'Lomo Saltado',
      precio: 12.5,
      cupos: 8,
      fecha: '2026-11-30',
      tipo_snapshot: 'cierre'
    });
  });

  test('POST /menus conserva respuesta HTTP 201 y cuerpo {id} cuando falla S3', async () => {
    const failingClient = {
      send: async () => {
        throw new Error('Simulated S3 failure');
      }
    };

    const exporter = createS3Exporter({
      env: {
        UNIFOOD_S3_ENABLED: 'true',
        S3_BUCKET_NAME: 'unifood-test-bucket',
        UNIFOOD_DATASET_ID: 'ds-cusco-01'
      },
      client: failingClient
    });
    app.setS3Exporter(exporter);

    const res = await fetch(`${baseUrl}/menus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombre: 'Aji de Gallina',
        descripcion: 'Menu estudiantil',
        precio: 10,
        cupos: 5,
        fecha: '2026-11-30'
      })
    });

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.deepStrictEqual(body, { id: 1 });
  });

  test('CLI exportCierre maneja 0 filas, fechas inválidas y menús anteriores sin inventar cupos', async () => {
    const sentCommands = [];
    const fakeClient = {
      send: async (cmd) => {
        sentCommands.push(cmd.input);
        return {};
      }
    };

    const env = {
      UNIFOOD_S3_ENABLED: 'true',
      S3_BUCKET_NAME: 'unifood-test-bucket',
      UNIFOOD_DATASET_ID: 'ds-cusco-01'
    };
    const exporter = createS3Exporter({ env, client: fakeClient });

    const emptyRes = await runExportCierre({
      fecha: '2026-12-01',
      dbPath: tempDbPath,
      env,
      s3Exporter: exporter
    });
    assert.deepStrictEqual(emptyRes, { total: 0, success: 0, failed: 0 });
    assert.strictEqual(sentCommands.length, 0);

    await assert.rejects(
      () => runExportCierre({ fecha: '2026-02-30', dbPath: tempDbPath, env, s3Exporter: exporter }),
      /Fecha inválida/
    );

    db.prepare('INSERT INTO menus (id, nombre, descripcion, precio, cupos, fecha) VALUES (?, ?, ?, ?, ?, ?)')
      .run(42, 'Menu Historico', 'Previo a S3', 9.5, 3, '2026-11-28');

    const histRes = await runExportCierre({
      fecha: '2026-11-28',
      dbPath: tempDbPath,
      env,
      s3Exporter: exporter
    });
    assert.deepStrictEqual(histRes, { total: 1, success: 1, failed: 0 });
    const exported = JSON.parse(sentCommands[0].Body.trim());
    assert.deepStrictEqual(exported, {
      dataset_id: 'ds-cusco-01',
      id: 42,
      nombre: 'Menu Historico',
      precio: 9.5,
      cupos: 3,
      fecha: '2026-11-28',
      tipo_snapshot: 'cierre'
    });
  });
});
