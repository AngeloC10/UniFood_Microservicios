const { randomUUID } = require('node:crypto');

const ID_VALIDO = /^[a-z0-9][a-z0-9-]{0,62}$/;

function createS3Exporter({ env = process.env, client, PutObjectCommand, timeoutMs = 3000 } = {}) {
  if (env.UNIFOOD_S3_ENABLED !== 'true') return { enabled: false, exportValidation: async () => {} };
  const bucket = env.S3_BUCKET_NAME;
  const datasetId = env.UNIFOOD_DATASET_ID;
  if (!bucket || !datasetId || !ID_VALIDO.test(datasetId)) {
    throw new Error('UNIFOOD_S3_ENABLED requiere S3_BUCKET_NAME y un UNIFOOD_DATASET_ID válido.');
  }
  let s3 = client;
  let Command = PutObjectCommand;
  if (!s3 || !Command) {
    const sdk = require('@aws-sdk/client-s3');
    Command = Command || sdk.PutObjectCommand;
    s3 = s3 || new sdk.S3Client({ region: env.AWS_REGION || 'us-east-1' });
  }
  return {
    enabled: true,
    async exportValidation({ id, estudianteId, estado, eventAt = new Date().toISOString(), eventId = randomUUID() }) {
      const payload = { dataset_id: datasetId, event_id: eventId, id: Number(id), estudiante_id: Number(estudianteId), estado, event_at: eventAt };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await s3.send(new Command({ Bucket: bucket, Key: `validaciones/${datasetId}/${eventId}.json`, Body: `${JSON.stringify(payload)}\n`, ContentType: 'application/json' }), { abortSignal: controller.signal });
        return payload;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { createS3Exporter, ID_VALIDO };
