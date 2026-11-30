const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const DEFAULT_DB_PATH = path.join(__dirname, '../pedidos.sqlite');
const DATASET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

function readConfig(env = process.env) {
  if (env.UNIFOOD_S3_ENABLED !== 'true') return { enabled: false };

  const bucket = env.S3_BUCKET_NAME;
  const datasetId = env.UNIFOOD_DATASET_ID;
  if (!bucket || !DATASET_ID_PATTERN.test(datasetId || '')) {
    throw new Error('S3 requiere S3_BUCKET_NAME y un UNIFOOD_DATASET_ID válido.');
  }

  return {
    enabled: true,
    bucket,
    datasetId,
    region: env.AWS_REGION || 'us-east-1'
  };
}

function isValidDateTime(year, month, day, hour, minute, second) {
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

function normalizeCreatedAt(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !value.trim()) throw new Error('created_at inválido');

  const raw = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const localTimestamp = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(raw);
  const zonedTimestamp = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/i.exec(raw);

  let isoInput;
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    if (!isValidDateTime(Number(year), Number(month), Number(day), 0, 0, 0)) {
      throw new Error('created_at inválido');
    }
    isoInput = `${raw}T00:00:00Z`;
  } else if (localTimestamp || zonedTimestamp) {
    const match = localTimestamp || zonedTimestamp;
    const [, year, month, day, hour, minute, second, , zone] = match;
    if (!isValidDateTime(Number(year), Number(month), Number(day), Number(hour), Number(minute), Number(second))) {
      throw new Error('created_at inválido');
    }
    if (zone && zone.toUpperCase() !== 'Z') {
      const offset = /[+-](\d{2}):(\d{2})$/.exec(zone);
      if (Number(offset[1]) > 23 || Number(offset[2]) > 59) throw new Error('created_at inválido');
    }
    isoInput = `${raw.replace(' ', 'T')}${localTimestamp ? 'Z' : ''}`;
  } else {
    throw new Error('created_at inválido');
  }

  const date = new Date(isoInput);
  if (!Number.isFinite(date.getTime())) throw new Error('created_at inválido');
  return date.toISOString();
}

function mapPedido(row, datasetId) {
  return {
    dataset_id: datasetId,
    id: row.id,
    estudiante_id: row.estudiante_id ?? row.estudianteId,
    menu_id: row.menu_id ?? row.menuId,
    estado: row.estado,
    created_at: normalizeCreatedAt(row.created_at)
  };
}

function createS3Exporter({ config = readConfig(), client = null, PutObjectCommand = null } = {}) {
  if (!config.enabled) {
    return { enabled: false, async exportPedido() {} };
  }

  let clientInstance = client;
  let Command = PutObjectCommand;
  async function getS3() {
    if (!clientInstance || !Command) {
      const sdk = require('@aws-sdk/client-s3');
      clientInstance ||= new sdk.S3Client({ region: config.region });
      Command ||= sdk.PutObjectCommand;
    }
    return { client: clientInstance, Command };
  }

  return {
    enabled: true,
    async exportPedido(row) {
      const payload = mapPedido(row, config.datasetId);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const { client: s3, Command: PutCommand } = await getS3();
        await s3.send(new PutCommand({
          Bucket: config.bucket,
          Key: `pedidos/${config.datasetId}/${payload.id}.json`,
          Body: `${JSON.stringify(payload)}\n`,
          ContentType: 'application/json'
        }), { abortSignal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

function openReadOnlyDatabase(dbPath) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, (error) => {
      if (error) reject(error);
      else resolve(db);
    });
  });
}

function getDeliveredRows(db) {
  return new Promise((resolve, reject) => {
    db.all(`
      SELECT id, estudianteId AS estudiante_id, menuId AS menu_id, estado, created_at
      FROM pedidos
      WHERE estado = 'ENTREGADO'
      ORDER BY id
    `, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

function closeDatabase(db) {
  return new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
}

async function exportDeliveredOrders({ dbPath = process.env.DB_PATH || DEFAULT_DB_PATH, exporter } = {}) {
  if (!exporter?.enabled) throw new Error('La exportación requiere UNIFOOD_S3_ENABLED=true.');
  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    throw new Error('No se encontró una base SQLite existente para exportar.');
  }

  const db = await openReadOnlyDatabase(dbPath);
  let succeeded = 0;
  let failed = 0;
  try {
    const rows = await getDeliveredRows(db);
    for (const row of rows) {
      try {
        await exporter.exportPedido(row);
        succeeded += 1;
      } catch (error) {
        failed += 1;
        console.error(`Falló la exportación de un pedido (${error.name || 'Error'}).`);
      }
    }
  } finally {
    await closeDatabase(db);
  }

  console.log(`Exportación terminada: ${succeeded} correctos, ${failed} fallidos.`);
  return { succeeded, failed };
}

module.exports = {
  DEFAULT_DB_PATH,
  readConfig,
  normalizeCreatedAt,
  mapPedido,
  createS3Exporter,
  exportDeliveredOrders
};
