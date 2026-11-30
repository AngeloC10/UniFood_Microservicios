const test = require('node:test');
const assert = require('node:assert/strict');
const { createS3Exporter } = require('../src/s3Exporter');

test('configuración apagada no crea cliente ni requiere configuración AWS', () => {
  const exporter = createS3Exporter({ env: { UNIFOOD_S3_ENABLED: 'false' } });
  assert.strictEqual(exporter.enabled, false);
  return exporter.exportValidation({ id: 1 });
});

test('exige bucket y dataset válido al activar', () => {
  assert.throws(() => createS3Exporter({ env: { UNIFOOD_S3_ENABLED: 'true' } }), /S3_BUCKET_NAME/);
  assert.throws(() => createS3Exporter({ env: {
    UNIFOOD_S3_ENABLED: 'true', S3_BUCKET_NAME: 'bucket', UNIFOOD_DATASET_ID: 'Invalid_ID',
  } }), /UNIFOOD_DATASET_ID/);
});

test('escribe proyección exacta con clave estable por evento y transporte inyectado', async () => {
  let captured;
  let request;
  class Command { constructor(input) { this.input = input; } }
  const exporter = createS3Exporter({
    env: { UNIFOOD_S3_ENABLED: 'true', S3_BUCKET_NAME: 'fake-bucket', UNIFOOD_DATASET_ID: 'local-test' },
    client: { send: async (cmd, options) => { captured = cmd.input; request = options; } },
    PutObjectCommand: Command,
  });
  await exporter.exportValidation({
    id: 13, estudianteId: 24, estado: 'APROBADO',
    eventId: '11111111-1111-4111-8111-111111111111', eventAt: '2026-05-06T07:08:09.000Z',
  });
  assert.deepStrictEqual(captured, {
    Bucket: 'fake-bucket',
    Key: 'validaciones/local-test/11111111-1111-4111-8111-111111111111.json',
    Body: '{"dataset_id":"local-test","event_id":"11111111-1111-4111-8111-111111111111","id":13,"estudiante_id":24,"estado":"APROBADO","event_at":"2026-05-06T07:08:09.000Z"}\n',
    ContentType: 'application/json',
  });
  assert(request.abortSignal instanceof AbortSignal);
});
