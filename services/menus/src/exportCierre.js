const Database = require('better-sqlite3');
const fs = require('node:fs');
const path = require('node:path');
const { createS3Exporter } = require('./s3Exporter');

function fechaValida(fecha) {
  if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return false;
  }

  const fechaISO = new Date(`${fecha}T00:00:00Z`);

  return Number.isFinite(fechaISO.getTime()) &&
    fechaISO.toISOString().slice(0, 10) === fecha;
}

async function runExportCierre(options = {}) {
  const fecha = options.fecha;
  const env = options.env || process.env;

  if (!fechaValida(fecha)) {
    throw new Error(`Fecha inválida "${fecha}". Uso esperado: npm run export:s3 -- AAAA-MM-DD`);
  }

  if (env.UNIFOOD_S3_ENABLED !== 'true') {
    throw new Error('La exportación S3 debe estar activa (UNIFOOD_S3_ENABLED=true) para ejecutar el cierre.');
  }

  const exporter = options.s3Exporter || createS3Exporter({ env });
  const dbPath = options.dbPath || env.DB_PATH || path.join(__dirname, '../data/menus.sqlite');

  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    throw new Error(`No existe la base de datos SQLite en: ${dbPath}`);
  }

  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  let rows = [];

  try {
    rows = db.prepare(
      'SELECT id, nombre, precio, cupos, fecha FROM menus WHERE fecha = ? ORDER BY id ASC'
    ).all(fecha);
  } finally {
    db.close();
  }

  if (rows.length === 0) {
    console.log(`[CLI][menus] 0 filas encontradas para la fecha ${fecha}. No se exportaron objetos.`);
    return { total: 0, success: 0, failed: 0 };
  }

  let success = 0;
  let failed = 0;

  for (const row of rows) {
    const res = await exporter.exportMenuSnapshot(row, 'cierre');
    if (res.ok) {
      success += 1;
    } else {
      failed += 1;
    }
  }

  console.log(`[CLI][menus] Resumen cierre (${fecha}): total=${rows.length}, exitosos=${success}, fallidos=${failed}`);

  if (failed > 0) {
    throw new Error(`Falló la exportación de ${failed} de ${rows.length} registros de cierre.`);
  }

  return { total: rows.length, success, failed };
}

if (require.main === module) {
  const fechaArg = process.argv[2];
  runExportCierre({ fecha: fechaArg, env: process.env })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[CLI][menus] ERROR: ${err.message}`);
      process.exit(1);
    });
}

module.exports = {
  fechaValida,
  runExportCierre
};
