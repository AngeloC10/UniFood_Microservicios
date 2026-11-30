const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');

const DATASET_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,62}$/;

let sharedClient = null;
let injectedTransport = null;

function setInjectedTransport(transport) {
  injectedTransport = transport;
}

function getConfiguration(overrideConfig = {}) {
  const enabled = overrideConfig.UNIFOOD_S3_ENABLED !== undefined
    ? overrideConfig.UNIFOOD_S3_ENABLED === 'true' || overrideConfig.UNIFOOD_S3_ENABLED === true
    : process.env.UNIFOOD_S3_ENABLED === 'true';

  const bucketName = overrideConfig.S3_BUCKET_NAME || process.env.S3_BUCKET_NAME;
  const datasetId = overrideConfig.UNIFOOD_DATASET_ID || process.env.UNIFOOD_DATASET_ID;
  const region = overrideConfig.AWS_REGION || process.env.AWS_REGION || 'us-east-1';

  return { enabled, bucketName, datasetId, region };
}

function validateConfiguration(config) {
  if (!config.enabled) {
    return;
  }
  if (!config.bucketName || typeof config.bucketName !== 'string' || !config.bucketName.trim()) {
    throw new Error('S3_BUCKET_NAME es obligatorio cuando UNIFOOD_S3_ENABLED=true');
  }
  if (!config.datasetId || typeof config.datasetId !== 'string' || !DATASET_ID_REGEX.test(config.datasetId)) {
    throw new Error('UNIFOOD_DATASET_ID debe cumplir con el formato ^[a-z0-9][a-z0-9-]{0,62}$');
  }
}

function getS3Client(config) {
  if (injectedTransport) {
    return injectedTransport;
  }
  if (!sharedClient) {
    sharedClient = new S3Client({ region: config.region });
  }
  return sharedClient;
}

async function exportarEstudianteS3({ id, universidad }, options = {}) {
  const config = getConfiguration(options.configOverride);

  if (!config.enabled) {
    return { enabled: false, exported: false };
  }

  validateConfiguration(config);

  const key = `estudiantes/${config.datasetId}/${id}.json`;

  // Proyección mínima acordada: dataset_id, id, universidad (sin datos personales)
  const payloadObj = {
    dataset_id: config.datasetId,
    id: Number(id),
    universidad: String(universidad)
  };

  // Objeto JSON compacto más salto de línea
  const body = JSON.stringify(payloadObj) + '\n';

  // Límite acotado de 3 segundos por objeto mediante señal de aborto
  const abortSignal = AbortSignal.timeout(options.timeoutMs || 3000);

  const client = options.client || getS3Client(config);

  try {
    const command = new PutObjectCommand({
      Bucket: config.bucketName,
      Key: key,
      Body: body,
      ContentType: 'application/json'
    });

    await client.send(command, { abortSignal });
    return { enabled: true, exported: true, key, payload: payloadObj };
  } catch (error) {
    // Registro sin exponer secretos ni credenciales
    console.error(`[S3 Error] Fallo al exportar objeto ${key}:`, error.message);
    return { enabled: true, exported: false, key, error: error.message };
  }
}

module.exports = {
  exportarEstudianteS3,
  getConfiguration,
  validateConfiguration,
  setInjectedTransport
};
