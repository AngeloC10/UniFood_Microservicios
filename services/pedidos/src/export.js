const { createS3Exporter, exportDeliveredOrders, readConfig } = require('./s3Exporter');

async function main() {
  const config = readConfig();
  if (!config.enabled) throw new Error('Activa UNIFOOD_S3_ENABLED=true para exportar.');
  const result = await exportDeliveredOrders({ exporter: createS3Exporter({ config }) });
  if (result.failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`No se pudo completar la exportación de pedidos (${error.name || 'Error'}).`);
  process.exitCode = 1;
});
