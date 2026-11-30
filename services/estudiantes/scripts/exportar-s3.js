// scripts/exportar-s3.js - Script CLI de volcado del padrón a Amazon S3
const { abrirDbSoloLectura } = require('../src/db');
const {
  exportarEstudianteS3,
  getConfiguration,
  validateConfiguration
} = require('../src/s3Exporter');

async function main() {
  const config = getConfiguration();

  if (!config.enabled) {
    console.error('[Error S3 CLI] La exportación está desactivada. Exige UNIFOOD_S3_ENABLED=true para ejecutar este comando.');
    process.exit(1);
  }

  try {
    validateConfiguration(config);
  } catch (err) {
    console.error(`[Error S3 CLI Configuración]: ${err.message}`);
    process.exit(1);
  }

  let db = null;
  try {
    db = abrirDbSoloLectura();
  } catch (err) {
    console.error(`[Error S3 CLI Base de Datos]: ${err.message}`);
    process.exit(1);
  }

  try {
    const stmt = db.prepare('SELECT id, universidad FROM estudiantes ORDER BY id ASC');
    const estudiantes = stmt.all();

    console.log(`[S3 CLI] Dataset: ${config.datasetId} | Bucket: ${config.bucketName}`);
    console.log(`[S3 CLI] Registros a exportar: ${estudiantes.length}`);

    let exitos = 0;
    let fallos = 0;

    for (const est of estudiantes) {
      const res = await exportarEstudianteS3({
        id: est.id,
        universidad: est.universidad
      });

      if (res.exported) {
        exitos++;
        console.log(`[S3 OK] Exportado: ${res.key}`);
      } else {
        fallos++;
        console.error(`[S3 FALLO] ${res.key}: ${res.error}`);
      }
    }

    console.log(`[S3 CLI Resumen] Total: ${estudiantes.length} | Éxitos: ${exitos} | Fallos: ${fallos}`);

    if (fallos > 0) {
      process.exit(1);
    }
  } catch (err) {
    console.error('[Error S3 CLI Ejecución]:', err.message);
    process.exit(1);
  } finally {
    if (db) {
      db.close();
    }
  }
}

main().catch(err => {
  console.error('[Error S3 CLI Inesperado]:', err);
  process.exit(1);
});
