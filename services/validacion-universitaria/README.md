# Validación universitaria y exportación S3

La API conserva sus rutas y respuestas. Cada transición real de `PENDIENTE` o de una decisión previa a `APROBADO`/`RECHAZADO` se confirma en SQLite y luego produce un evento de auditoría independiente. Repetir el mismo estado devuelve el resultado normal sin crear otro evento. Una reevaluación al otro estado genera un UUID y una marca de tiempo ISO 8601 nuevos.

El JSON se escribe en `validaciones/<dataset_id>/<event_id>.json` y contiene solo `dataset_id`, `event_id`, `id`, `estudiante_id`, `estado` y `event_at`. No incluye el número de carné. No se reconstruyen eventos anteriores a la activación desde el estado presente.

## Configuración

La exportación está apagada salvo que `UNIFOOD_S3_ENABLED=true`. Al activarla se requieren `S3_BUCKET_NAME` y `UNIFOOD_DATASET_ID` (minúsculas, números y guiones, hasta 63 caracteres); `AWS_REGION` usa `us-east-1` por defecto. El SDK usa la cadena estándar de credenciales AWS. El intento por objeto termina en un máximo de 3 segundos. La falta de configuración válida detiene el servicio al arrancar. Con exportación desactivada no se crea cliente AWS.

## Desarrollo local

Usa datos ficticios. En una terminal:

```sh
cd services/validacion-universitaria
npm ci
DB_PATH=./data/validaciones.sqlite npm start
```

Para crear una solicitud, el servicio de estudiantes debe tener un estudiante ficticio con ID `1`:

```sh
curl -sS -X POST http://localhost:3002/validaciones \
  -H 'content-type: application/json' \
  -d '{"estudianteId":1,"numeroCarne":"FICTICIO-001","fechaVencimiento":"2027-12-31"}'
```

Usa el `id` retornado para generar una decisión y luego reevaluarla:

```sh
curl -sS -X PATCH http://localhost:3002/validaciones/ID \
  -H 'content-type: application/json' -d '{"estado":"APROBADO"}'
curl -sS -X PATCH http://localhost:3002/validaciones/ID \
  -H 'content-type: application/json' -d '{"estado":"RECHAZADO"}'
```

## Compose

Con la pila levantada, el puerto publicado es `3002`:

```sh
docker compose up -d validacion-universitaria
curl -sS -X PATCH http://localhost:3002/validaciones/ID \
  -H 'content-type: application/json' -d '{"estado":"APROBADO"}'
```

Para una pila local aislada, habilita exportación solo con credenciales propias y autorizadas, bucket de pruebas y un dataset de prueba; nunca uses el dataset operativo en datos ficticios. En Compose, configura las variables AWS en el entorno antes de arrancar el servicio. Conserva el volumen `validaciones_data` si se repite la carga con el mismo dataset.

## Límite de auditoría

SQLite confirma primero para proteger la respuesta y el estado de la API. El intento S3 ocurre después y tiene tiempo acotado. Si falla, el HTTP sigue respondiendo con éxito porque el cambio ya está persistido; sin una cola o outbox, ese evento puede quedar incompleto. El servicio registra únicamente el éxito o fallo, sin carné ni contenido del evento. Investiga el mensaje de fallo y vuelve a evaluar el registro para generar un nuevo evento solo si cambia su estado; no se infieren decisiones anteriores automáticamente.
