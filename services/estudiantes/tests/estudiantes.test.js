const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { initDb, cerrarDb } = require('../src/db');
const { setInjectedTransport, exportarEstudianteS3 } = require('../src/s3Exporter');
const app = require('../src/app');

test.beforeEach(() => {
  cerrarDb();
  initDb(':memory:');
  setInjectedTransport(null);
  delete process.env.UNIFOOD_S3_ENABLED;
  delete process.env.S3_BUCKET_NAME;
  delete process.env.UNIFOOD_DATASET_ID;
});

test.after(() => {
  cerrarDb();
  setInjectedTransport(null);
});

test('GET /health responde 200 con status ok', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /estudiantes registra un estudiante (201) y no llama a S3 cuando está desactivado', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    let s3Llamado = false;
    setInjectedTransport({
      send: async () => {
        s3Llamado = true;
      }
    });

    const payload = {
      nombres: 'Jose Leonardo',
      apellidos: 'Cruz Gonzales',
      universidad: 'Universidad Continental',
      codigoUniversitario: 'U20261001'
    };

    const res = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(data.nombres, payload.nombres);
    assert.equal(s3Llamado, false, 'No debe invocar a S3 si UNIFOOD_S3_ENABLED no está activo');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /estudiantes exporta a S3 con clave estable y proyección mínima sin datos personales', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    process.env.UNIFOOD_S3_ENABLED = 'true';
    process.env.S3_BUCKET_NAME = 'unifood-datalake-test';
    process.env.UNIFOOD_DATASET_ID = 'dataset-test-01';

    let comandoRecibido = null;
    setInjectedTransport({
      send: async (command) => {
        comandoRecibido = command;
        return {};
      }
    });

    const payload = {
      nombres: 'Ana Maria',
      apellidos: 'Quispe Mamani',
      universidad: 'Universidad Continental',
      codigoUniversitario: 'U20261002'
    };

    const res = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    assert.equal(res.status, 201);
    const estudianteGuardado = await res.json();

    // Verificación de invocación a S3
    assert.ok(comandoRecibido, 'S3Client.send debió ser llamado');
    assert.equal(comandoRecibido.input.Bucket, 'unifood-datalake-test');

    // Clave estable: estudiantes/<dataset_id>/<id>.json
    assert.equal(comandoRecibido.input.Key, `estudiantes/dataset-test-01/${estudianteGuardado.id}.json`);
    assert.equal(comandoRecibido.input.ContentType, 'application/json');

    // Validación estricta de la proyección mínima y ausencia de datos personales
    const bodyStr = comandoRecibido.input.Body;
    assert.ok(bodyStr.endsWith('\n'), 'Debe terminar en salto de línea');

    const jsonParsed = JSON.parse(bodyStr.trim());
    assert.equal(jsonParsed.dataset_id, 'dataset-test-01');
    assert.equal(jsonParsed.id, estudianteGuardado.id);
    assert.equal(jsonParsed.universidad, 'Universidad Continental');

    // Ausencia de datos personales
    assert.equal(jsonParsed.nombres, undefined, 'El JSON en S3 NO debe incluir nombres');
    assert.equal(jsonParsed.apellidos, undefined, 'El JSON en S3 NO debe incluir apellidos');
    assert.equal(jsonParsed.codigoUniversitario, undefined, 'El JSON en S3 NO debe incluir carné universitario');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /estudiantes tolera fallos de S3 y conserva respuesta HTTP 201', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    process.env.UNIFOOD_S3_ENABLED = 'true';
    process.env.S3_BUCKET_NAME = 'unifood-datalake-test';
    process.env.UNIFOOD_DATASET_ID = 'dataset-test-02';

    // Simular fallo de red o rechazo en AWS S3
    setInjectedTransport({
      send: async () => {
        throw new Error('Connection timeout to S3 endpoint');
      }
    });

    const payload = {
      nombres: 'Carlos',
      apellidos: 'Perez',
      universidad: 'Universidad San Antonio Abad',
      codigoUniversitario: 'U20261003'
    };

    const res = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    // La respuesta HTTP NO debe fallar a pesar del error de S3
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(typeof data.id, 'number');
    assert.equal(data.nombres, 'Carlos');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /estudiantes rechaza peticion con campos faltantes (400) y no llama a S3', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    process.env.UNIFOOD_S3_ENABLED = 'true';
    process.env.S3_BUCKET_NAME = 'unifood-datalake-test';
    process.env.UNIFOOD_DATASET_ID = 'dataset-test-03';

    let s3Llamado = false;
    setInjectedTransport({
      send: async () => { s3Llamado = true; }
    });

    const res = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombres: '', apellidos: 'Test' })
    });

    assert.equal(res.status, 400);
    assert.equal(s3Llamado, false, 'No debe invocar a S3 si la validación HTTP falla');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /estudiantes rechaza duplicado de codigo (409) y no llama a S3 en el rechazo', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    process.env.UNIFOOD_S3_ENABLED = 'true';
    process.env.S3_BUCKET_NAME = 'unifood-datalake-test';
    process.env.UNIFOOD_DATASET_ID = 'dataset-test-04';

    let llamadasS3 = 0;
    setInjectedTransport({
      send: async () => { llamadasS3++; }
    });

    const payload = {
      nombres: 'Estudiante',
      apellidos: 'Original',
      universidad: 'Universidad Continental',
      codigoUniversitario: 'U99999'
    };

    const res1 = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.equal(res1.status, 201);
    assert.equal(llamadasS3, 1);

    const res2 = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombres: 'Estudiante',
        apellidos: 'Duplicado',
        universidad: 'Universidad Continental',
        codigoUniversitario: 'U99999'
      })
    });
    assert.equal(res2.status, 409);
    assert.equal(llamadasS3, 1, 'No debe llamar a S3 al rechazar por duplicado');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /estudiantes/:id devuelve 200 para existente y 404 para inexistente', async () => {
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const port = server.address().port;

    const resPost = await fetch(`http://127.0.0.1:${port}/estudiantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nombres: 'Diana',
        apellidos: 'Ramos',
        universidad: 'Universidad Continental',
        codigoUniversitario: 'U20261005'
      })
    });
    const est = await resPost.json();

    const resGet = await fetch(`http://127.0.0.1:${port}/estudiantes/${est.id}`);
    assert.equal(resGet.status, 200);
    const getBody = await resGet.json();
    assert.equal(getBody.id, est.id);

    const res404 = await fetch(`http://127.0.0.1:${port}/estudiantes/999999`);
    assert.equal(res404.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Repeticion de volcado usa exactamente las mismas claves estables', async () => {
  const config = {
    UNIFOOD_S3_ENABLED: 'true',
    S3_BUCKET_NAME: 'unifood-datalake-test',
    UNIFOOD_DATASET_ID: 'dataset-idempotente-01'
  };

  const claves = [];
  const fakeTransport = {
    send: async (command) => {
      claves.push(command.input.Key);
      return {};
    }
  };

  // Primera exportación del estudiante con ID 42
  await exportarEstudianteS3({ id: 42, universidad: 'Continental' }, {
    configOverride: config,
    client: fakeTransport
  });

  // Segunda exportación del mismo estudiante con ID 42
  await exportarEstudianteS3({ id: 42, universidad: 'Continental' }, {
    configOverride: config,
    client: fakeTransport
  });

  assert.equal(claves.length, 2);
  assert.equal(claves[0], 'estudiantes/dataset-idempotente-01/42.json');
  assert.equal(claves[1], 'estudiantes/dataset-idempotente-01/42.json', 'La clave debe ser idéntica para no duplicar en Athena');
});
