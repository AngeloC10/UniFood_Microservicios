const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const DATASET_REGEX = /^[a-z0-9][a-z0-9-]{0,62}$/;
const TIMEOUT_MS = 3000;

function readConfig(env = process.env) {
  const enabled = env.UNIFOOD_S3_ENABLED === 'true';
  const bucket = (env.S3_BUCKET_NAME || '').trim();
  const datasetId = (env.UNIFOOD_DATASET_ID || '').trim();
  const region = (env.AWS_REGION || 'us-east-1').trim();

  if (enabled) {
    if (!bucket) {
      throw new Error('Configuración S3 inválida: S3_BUCKET_NAME es obligatorio cuando UNIFOOD_S3_ENABLED=true.');
    }
    if (!datasetId || !DATASET_REGEX.test(datasetId)) {
      throw new Error('Configuración S3 inválida: UNIFOOD_DATASET_ID debe cumplir ^[a-z0-9][a-z0-9-]{0,62}$.');
    }
  }

  return { enabled, bucket, datasetId, region };
}

function createS3Exporter(options = {}) {
  const config = options.config || readConfig(options.env || process.env);
  let client = options.client || null;

  function getClient() {
    if (!client) {
      client = new S3Client({ region: config.region });
    }
    return client;
  }

  async function exportMenuSnapshot(menuRow, tipoSnapshot) {
    if (!config.enabled) {
      return { skipped: true };
    }

    if (tipoSnapshot !== 'alta' && tipoSnapshot !== 'cierre') {
      throw new Error(`tipo_snapshot inválido: ${tipoSnapshot}`);
    }

    const payload = {
      dataset_id: config.datasetId,
      id: Number(menuRow.id),
      nombre: String(menuRow.nombre),
      precio: Number(menuRow.precio),
      cupos: Number(menuRow.cupos),
      fecha: String(menuRow.fecha),
      tipo_snapshot: tipoSnapshot
    };

    const key = `menus/${config.datasetId}/${payload.id}-${tipoSnapshot}.json`;
    const body = `${JSON.stringify(payload)}\n`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || TIMEOUT_MS);

    try {
      const command = new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: body,
        ContentType: 'application/json'
      });

      await getClient().send(command, { abortSignal: controller.signal });
      console.log(`[S3][menus] Exportado (${tipoSnapshot}) -> ${key}`);
      return { ok: true, key };
    } catch (error) {
      console.error(`[S3][menus] Error al exportar (${tipoSnapshot}) -> ${key}: ${error.message}`);
      return { ok: false, key, error: error.message };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    config,
    exportMenuSnapshot
  };
}

module.exports = {
  readConfig,
  createS3Exporter,
  DATASET_REGEX
};
