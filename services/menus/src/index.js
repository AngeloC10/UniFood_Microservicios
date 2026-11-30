const { createS3Exporter } = require('./s3Exporter');
const app = require('./app');

// Valida la configuración S3 al iniciar el proceso del servicio.
app.setS3Exporter(createS3Exporter({ env: process.env }));

const port = Number(process.env.PORT || 3003);
app.listen(port, '0.0.0.0', () => console.log('menus escuchando en puerto ' + port));
