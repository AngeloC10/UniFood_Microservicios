const app = require('./app');
const { initDb } = require('./db');
const { getConfiguration, validateConfiguration } = require('./s3Exporter');

// Si S3 está activado, validar configuración al arrancar el proceso
const s3Config = getConfiguration();
if (s3Config.enabled) {
  validateConfiguration(s3Config);
}

initDb();

const port = Number(process.env.PORT || 3001);
app.listen(port, '0.0.0.0', () => console.log('estudiantes escuchando en puerto ' + port));
