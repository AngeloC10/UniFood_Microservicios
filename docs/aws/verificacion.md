# Verificación de la integración AWS

## Resultados de la rama local

Base compartida `e35582e`. Las pruebas se ejecutaron con Node 24, datos ficticios y la exportación desactivada, salvo una validación de la configuración de Compose con valores ficticios.

| Comprobación | Resultado |
| --- | --- |
| `npm ci` y `npm test` en cada servicio | Dependencias instaladas y 24 pruebas aprobadas. |
| `docker compose config -q` | Configuración válida en modo local y también con los siete valores AWS/UniFood ficticios. |
| `node --test tests/integration/athena-reportes.test.js` | Cinco consultas verificadas en SQLite en memoria. Pasaron el aislamiento por dataset, la prioridad del alta, el respaldo del cierre, la detección de pedidos sin menú y el caso sin decisiones. |
| `node --test tests/integration/sistema.test.js` | 17 pruebas del sistema aprobadas al correr junto con la prueba de reportes. |
| `UNIFOOD_INTEGRATION_MODE=docker node --test tests/integration/sistema.test.js` | 17 pruebas aprobadas, incluida la persistencia de SQLite tras reiniciar. |
| `aws sts get-caller-identity --query Account --output text` | AWS rechazó la sesión configurada con `InvalidClientTokenId`. |
| Consulta de PR contra `main` en GitHub | La consulta de los 20 PR más recientes no devolvió ramas `feat/aws-*`. Los checks de esos PR quedan pendientes. |

Pendientes en AWS: confirmar cuenta, región, bucket, workgroup y permisos efectivos, aprovisionar S3 y Athena, aplicar el DDL, ejecutar el flujo ficticio con los cuatro exportadores integrados y habilitar la pila operativa. Registra el SHA integrado y los checks de los cinco PR al revisar la integración. Para cada rama, `git diff --name-only e35582e...RAMA` debe mostrar solo su ámbito del plan. Integra la infraestructura después de los servicios y repite las pruebas HTTP y Docker con la exportación apagada.

## Flujo ficticio en S3 y Athena

Sigue la [guía de operación](README.md) para confirmar la sesión y el esquema. En el host Compose, prepara un proyecto nuevo y un `.env.verificacion` con `UNIFOOD_S3_ENABLED=true`, el bucket, la región y un dataset nuevo de verificación. Usa volúmenes vacíos para tener conteos reproducibles. Los puertos publicados 3001 a 3004 deben estar disponibles. Exporta las tres variables temporales de tu sesión en la terminal y arranca la pila con los cuatro exportadores integrados.

```bash
compose_verificacion() {
  docker compose --env-file .env.verificacion -p unifood-verificacion "$@"
}

compose_verificacion config -q
compose_verificacion up -d --build --wait
```

Usa un nombre de proyecto nuevo si ya existe `unifood-verificacion` con datos. Ejecuta el flujo desde Bash con `curl` y `jq` en el mismo host:

```bash
(
  set -euo pipefail
  enviar_json() {
    curl --silent --show-error --fail-with-body --max-time 30 \
      --request "$1" --header 'Content-Type: application/json' --data "$3" "$2"
  }

  fecha_menu=$(date +%F)
  vencimiento=$(date -d '+1 year' +%F)
  codigo="AWS-VERIF-$(date +%s)-${RANDOM}"
  estudiante_id=$(enviar_json POST http://localhost:3001/estudiantes \
    "$(jq -nc --arg codigo "$codigo" \
      '{nombres:"Estudiante",apellidos:"Ficticio",universidad:"Universidad Continental",codigoUniversitario:$codigo}')" \
    | jq -er .id)
  validacion_id=$(enviar_json POST http://localhost:3002/validaciones \
    "$(jq -nc --argjson id "$estudiante_id" --arg fecha "$vencimiento" \
      '{estudianteId:$id,numeroCarne:"CARNE-FICTICIO",fechaVencimiento:$fecha}')" \
    | jq -er .id)
  enviar_json PATCH "http://localhost:3002/validaciones/$validacion_id" \
    '{"estado":"APROBADO"}' | jq -e '.estado == "APROBADO"'

  menu_id=$(enviar_json POST http://localhost:3003/menus \
    "$(jq -nc --arg fecha "$fecha_menu" \
      '{nombre:"Menú de verificación",descripcion:"Datos ficticios",precio:10,cupos:5,fecha:$fecha}')" \
    | jq -er .id)
  pedido_id=$(enviar_json POST http://localhost:3004/pedidos \
    "$(jq -nc --argjson estudiante "$estudiante_id" --argjson menu "$menu_id" \
      '{estudianteId:$estudiante,menuId:$menu}')" \
    | jq -er .id)
  enviar_json PATCH "http://localhost:3004/pedidos/$pedido_id" \
    '{"estado":"LISTO"}' | jq -e '.estado == "LISTO"'
  enviar_json PATCH "http://localhost:3004/pedidos/$pedido_id" \
    '{"estado":"ENTREGADO"}' | jq -e '.estado == "ENTREGADO"'

  compose_verificacion exec -T menus npm run export:s3 -- "$fecha_menu"
  printf 'Estudiante %s | Validación %s | Menú %s | Pedido %s\n' \
    "$estudiante_id" "$validacion_id" "$menu_id" "$pedido_id"
)
```

1. Comprueba en S3 las claves y campos del contrato. Espera un estudiante en `estudiantes/<dataset>/`, un evento aprobado en `validaciones/<dataset>/`, dos fotos en `menus/<dataset>/` y un pedido entregado en `pedidos/<dataset>/`. El HTTP exitoso confirma la persistencia en SQLite. Comprueba cada objeto para confirmar su escritura en S3.
2. Ejecuta [reportes.sql](reportes.sql) con ese dataset. Espera conteos de 1 estudiante, 1 evento, 2 fotos y 1 pedido. El ranking debe devolver 1 entrega e ingresos estimados de 10. El porcentaje de aprobación debe ser 100 y el consumo neto, 1 cupo. La consulta de pedidos sin menú debe devolver cero filas. En la ejecución de Athena, confirma que el resultado quedó bajo `athena-results/`.
3. Ejecuta dos veces cada volcado `compose_verificacion exec -T estudiantes npm run export:s3` y `compose_verificacion exec -T pedidos npm run export:s3`. Repite la consulta de conteos y comprueba que las claves y los resultados se conservan.
4. Para aislar IDs de menú en Athena, repite el flujo en otro proyecto con SQLite vacías, un segundo dataset y un precio de menú distinto. Detén el primer proyecto antes de arrancar el segundo si comparten puertos. Comprueba que los IDs de menú sean iguales y que cada filtro devuelva su propio precio y una sola entrega. Conserva separados ambos datasets ficticios y detén la pila de verificación al finalizar.
5. Arranca o renueva la pila operativa según la [guía de operación](README.md) y comprueba los parámetros de los cuatro servicios. Verifica una escritura autorizada y su consulta después de recrear los contenedores con la sesión renovada.

## Evidencias para el cierre

- GitHub. SHA integrado, cinco PR y resultados de sus checks.
- Terminal. Versión de Node, resultados de las pruebas HTTP y Docker, host y proyecto Compose usados, salud y parámetros efectivos de la pila.
- S3. Cuenta, región, bucket, estado del bloqueo público y cifrado, claves generadas por servicio y claves tras repetir los volcados.
- Athena. Workgroup, ubicación efectiva de resultados, base y tablas, IDs de ejecución y resultados de conteos, ranking, decisiones, cupos y pedidos sin menú.
- Operación. Dataset persistente, verificación posterior a reinicio o renovación, permisos pendientes y responsable Angelo Ccama Condori. Conserva las evidencias sin secretos ni datos personales.
