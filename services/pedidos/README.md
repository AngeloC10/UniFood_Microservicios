# Exportación de pedidos a S3

La exportación está desactivada por defecto. Para habilitarla, configura `UNIFOOD_S3_ENABLED=true`, `S3_BUCKET_NAME`, `UNIFOOD_DATASET_ID` y opcionalmente `AWS_REGION` (por defecto `us-east-1`). El dataset debe cumplir `^[a-z0-9][a-z0-9-]{0,62}$`. El SDK usa la cadena estándar de credenciales de AWS; no se guardan credenciales en este servicio.

Al pasar un pedido a `ENTREGADO`, el servicio persiste primero el estado y luego intenta subir `pedidos/<dataset_id>/<id>.json`. La respuesta HTTP espera el intento, limitado a tres segundos, y conserva `{ id, estado }` aunque S3 falle. Los timestamps de SQLite sin zona se interpretan como UTC. Si `created_at` es inválido, el pedido queda entregado y se informa que se omitió su exportación.

## Volcado histórico

Desde `services/pedidos/`, ejecuta `npm run export:s3`. El comando usa `DB_PATH` o `pedidos.sqlite` en la carpeta del servicio, requiere una base existente y la abre en modo de solo lectura. Exporta solo pedidos `ENTREGADO`, muestra el total de éxitos y fallos y termina con código distinto de cero si algún objeto falla. Repetirlo conserva las mismas claves y reemplaza los objetos correspondientes.

Para ejecución local con una sesión AWS propia:

```sh
UNIFOOD_S3_ENABLED=true \
S3_BUCKET_NAME=nombre-del-bucket \
UNIFOOD_DATASET_ID=dataset-local-alexander \
AWS_REGION=us-east-1 \
npm start
```

En Compose, define esas variables en el entorno del servicio `pedidos` y monta su base SQLite mediante `DB_PATH`/el volumen ya configurado por la pila. Para exportar históricos dentro del contenedor en ejecución:

```sh
docker compose exec pedidos npm run export:s3
```

Usa un dataset distinto para una SQLite local divergente. Conserva el mismo dataset cuando vuelvas a exportar la misma pila y base. No copies credenciales temporales al repositorio; renueva la sesión autorizada en el entorno que inicia Compose antes de operar.
