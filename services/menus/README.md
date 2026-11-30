
## Exportación Analítica a Amazon S3 (`alta` y `cierre`)

### Variables de entorno
- `UNIFOOD_S3_ENABLED`: `true` para habilitar la exportación; `false` o ausente para desactivarla.
- `S3_BUCKET_NAME`: nombre del bucket S3 de destino (obligatorio si `UNIFOOD_S3_ENABLED=true`).
- `UNIFOOD_DATASET_ID`: identificador del dataset (`^[a-z0-9][a-z0-9-]{0,62}$`).
- `AWS_REGION`: región AWS (por defecto `us-east-1`).
- `DB_PATH`: ruta al archivo SQLite (por defecto `./data/menus.sqlite` en local o `/app/data/menus.sqlite` en Docker).

### Snapshot de `alta`
Se ejecuta automáticamente al registrar un menú válido mediante `POST /menus` y genera `menus/<dataset_id>/<id>-alta.json`.

### Snapshot de `cierre` (CLI)
Debe ejecutarse al finalizar el turno del día, **después de completar todas las reservas y compensaciones (`devolver-cupo`)** de esa fecha. Si existen menús previos a esta integración, el comando genera únicamente su foto `cierre` con los cupos disponibles actuales sin inventar cupos iniciales.

**Ejecución local (WSL):**
```bash
cd services/menus
UNIFOOD_S3_ENABLED=true S3_BUCKET_NAME=<TU_BUCKET> UNIFOOD_DATASET_ID=<TU_DATASET_ID> DB_PATH=./data/menus.sqlite npm run export:s3 -- 2026-11-30
```

**Ejecución en Docker Compose:**
```bash
docker compose exec menus npm run export:s3 -- 2026-11-30
```
