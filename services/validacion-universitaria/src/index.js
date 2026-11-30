const { createApp } = require('./app');
const { openDb } = require('./db');
const { createS3Exporter } = require('./s3Exporter');
const exporter = createS3Exporter();
const app = createApp({ db: openDb(), exporter });
const port = Number(process.env.PORT || 3002);
app.listen(port, '0.0.0.0', () => console.log('validacion-universitaria escuchando en puerto ' + port));
