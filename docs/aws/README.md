# Operación de UniFood con S3 y Athena

Angelo Ccama Condori opera la integración y renueva la sesión autorizada. Los cuatro microservicios y sus volúmenes SQLite se ejecutan en el host Docker Compose del equipo. S3 y Athena se despliegan en una misma región AWS. Registra en [verificación](verificacion.md) el host, proyecto Compose, cuenta, región, bucket, workgroup y dataset cuando queden confirmados.

## Preparar AWS

1. Inicia tu sesión autorizada del Lab y comprueba la cuenta con `aws sts get-caller-identity --query Account --output text`. Confirma el nombre del bucket y la región con el equipo. `us-east-1` es el valor por defecto de Compose.
2. En S3, crea o verifica el bucket de propósito general. Habilita las cuatro opciones de bloqueo de acceso público, conserva la propiedad de objetos en el propietario del bucket (ACL deshabilitadas) y configura cifrado predeterminado SSE-S3 (`AES256`). Usa un bucket de la cuenta y región acordadas. [Creación y configuración de buckets de S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/create-bucket-overview.html)
3. En Athena, selecciona `AwsDataCatalog` y configura la ubicación de resultados `s3://NOMBRE-DEL-BUCKET/athena-results/` en el workgroup autorizado o en los ajustes del editor. Si el workgroup impone su configuración, revisa la ubicación efectiva antes de consultar. [Configuración del workgroup de Athena](https://docs.aws.amazon.com/athena/latest/ug/workgroups-settings-override.html)
4. Con la identidad autorizada, comprueba los permisos mediante las operaciones que usarás. Los exportadores necesitan `s3:PutObject` en sus respectivos prefijos de datos. Athena necesita iniciar y recuperar ejecuciones en el workgroup, localizar y listar el bucket, leer los objetos de datos y escribir y leer los resultados. El DDL requiere permisos de lectura y creación en Glue para la base y las tablas, incluidos sus recursos antecesores en el catálogo. Si aplica Lake Formation, comprueba también sus permisos. [Permisos de Athena para S3](https://docs.aws.amazon.com/athena/latest/ug/s3-permissions.html) · [Permisos sobre el catálogo de Glue](https://docs.aws.amazon.com/athena/latest/ug/fine-grained-access-to-glue-resources.html)
5. Si el Lab devuelve `AccessDenied`, registra la operación, el servicio y el código del error. Coordina con el instructor los permisos o una cuenta autorizada antes de habilitar la pila operativa.

Comprobaciones de solo lectura con los valores acordados:

```bash
bucket='NOMBRE-DEL-BUCKET'
region='us-east-1'
workgroup='NOMBRE-DEL-WORKGROUP'

aws s3api get-bucket-location --bucket "$bucket" --region "$region"
aws s3api get-public-access-block --bucket "$bucket" --region "$region"
aws s3api get-bucket-encryption --bucket "$bucket" --region "$region"
aws athena get-work-group --work-group "$workgroup" --region "$region" \
  --query 'WorkGroup.Configuration.{ConfiguracionImpuesta:EnforceWorkGroupConfiguration,ResultadosS3:ResultConfiguration.OutputLocation}'
```

S3 puede devolver `null` como `LocationConstraint` para `us-east-1`. La comprobación efectiva de escritura y consulta se completa con el flujo ficticio antes de activar la operación. [Región de un bucket de S3](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetBucketLocation.html)

## Crear y comprobar el esquema

Sustituye `__S3_BUCKET__` en [ddl.sql](ddl.sql) y ejecuta cada sentencia por separado en Athena, empezando por la base `unifood_analytics_db`. Hive JSON SerDe espera un objeto JSON por línea. Cada tabla apunta a su prefijo raíz y lee los objetos de sus datasets. `athena-results/` queda fuera de las ubicaciones de las tablas. [Hive JSON SerDe en Athena](https://docs.aws.amazon.com/athena/latest/ug/hive-json-serde.html)

Selecciona `unifood_analytics_db` y ejecuta `SHOW CREATE TABLE estudiantes` por separado. Repite con `validaciones`, `menus` y `pedidos`. Compara columnas y tipos, SerDe, formato y URI `LOCATION` con el DDL. `IF NOT EXISTS` conserva las definiciones existentes. Si solo difiere la ubicación, corrige la ubicación de la tabla externa con un cambio de catálogo autorizado. Si difiere el esquema o SerDe, valida la definición corregida antes de aplicarla en Glue. Repite `SHOW CREATE TABLE` y consulta un dataset ficticio para verificar el cambio. [SHOW CREATE TABLE en Athena](https://docs.aws.amazon.com/athena/latest/ug/show-create-table.html)

## Consultar por dataset

Sustituye `__DATASET_ID__` en [reportes.sql](reportes.sql) por el ID elegido y ejecuta una sentencia a la vez. El ID identifica una instalación y cumple `^[a-z0-9][a-z0-9-]{0,62}$`. El filtro reduce las filas del resultado. Las tablas leen prefijos compartidos, así que el filtro SQL por sí solo no aísla el acceso a los objetos ni limita el escaneo a una partición.

| Consulta | Qué cuenta y qué queda fuera |
| --- | --- |
| Conteos | Cuenta estudiantes exportados, eventos de validación, fotos de menú y pedidos `ENTREGADO`. Excluye otros datasets y pedidos en otros estados. Un menú con ambas fotos aporta dos filas. |
| Ranking e ingresos | Cuenta cada pedido entregado con menú del mismo dataset. Prioriza el precio del alta y usa el precio del cierre si no hay alta. Excluye pedidos sin menú coincidente, pedidos en otros estados y menús sin entregas. Los ingresos son una estimación basada en el precio del menú. |
| Decisiones | Cuenta eventos `APROBADO` y `RECHAZADO`. Una reevaluación suma otra decisión y el porcentaje usa todas las decisiones reconocidas. Excluye otros estados y queda en `NULL` cuando no hay decisiones. |
| Cupos | Calcula los cupos disponibles del alta menos los del cierre. Excluye menús sin ambas fotos. Es el consumo neto al cierre y puede incluir reservas aún sin entrega. |
| Pedidos sin menú | Lista entregas sin una foto `alta` o `cierre` del menú en su dataset. Excluye pedidos con referencia válida y pedidos en otros estados. |

## Arranque con Docker Compose

El arranque local y CI usan `UNIFOOD_S3_ENABLED=false` por defecto, con valores de credenciales vacíos si no se configuran. Para validar el arranque básico con una sesión AWS abierta en la misma terminal, usa una terminal limpia o explícitamente quita las variables de sesión y desactiva la carga de `.env`. `docker compose config -q` valida sin imprimir el entorno. [Precedencia de variables en Compose](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)

Una vez integrados los cuatro exportadores, crea `.env.operativo` local a partir de [.env.example](../../.env.example). Fija `UNIFOOD_S3_ENABLED=true`, `S3_BUCKET_NAME`, `AWS_REGION` y `UNIFOOD_DATASET_ID`. Exporta `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` y `AWS_SESSION_TOKEN` de tu propia sesión en la terminal de Compose. Mantén los valores de sesión fuera de Git y de las evidencias. Los valores exportados en la terminal tienen prioridad sobre el archivo de entorno. Usa el mismo ID mientras conserves las SQLite y asigna otro al reinicializarlas o copiar la pila para que evolucione por separado. Conserva el nombre de proyecto que contiene los volúmenes operativos del equipo.

```bash
proyecto_operativo='NOMBRE-DEL-PROYECTO-EXISTENTE'
compose_operativo() {
  docker compose --env-file .env.operativo -p "$proyecto_operativo" "$@"
}

compose_operativo config -q
compose_operativo up -d --build --wait
compose_operativo ps
```

Puedes comprobar bucket, región, dataset y activación dentro de los cuatro contenedores sin imprimir credenciales:

```bash
for servicio in estudiantes validacion-universitaria menus pedidos; do
  compose_operativo exec -T "$servicio" node -e 'for (const k of ["UNIFOOD_S3_ENABLED","S3_BUCKET_NAME","UNIFOOD_DATASET_ID","AWS_REGION"]) console.log(k, process.env[k])'
done
```

Para ejecución nativa, usa tu perfil autorizado (`AWS_PROFILE`) con la cadena estándar del SDK. Si vas a usar el perfil, abre una terminal sin las tres variables de sesión de Compose. Exporta `UNIFOOD_S3_ENABLED`, `S3_BUCKET_NAME`, `UNIFOOD_DATASET_ID` y `AWS_REGION`. Carga dependencias con `npm ci` y arranca desde el directorio de cada servicio según el [README del repositorio](../../README.md). El CLI usa el `DB_PATH` de su proceso o la ruta predeterminada del servicio. [Credenciales del SDK de JavaScript](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html)

## Renovar sesión y recuperar exportaciones

Al caducar la sesión del Lab, las API siguen confirmando las operaciones que llegaron a SQLite. Los intentos de exportación pueden fallar. Angelo debe renovar la sesión, reemplazar las tres variables y recrear los contenedores para que tomen el nuevo entorno y conserven sus volúmenes:

```bash
aws sts get-caller-identity --query Account --output text
compose_operativo up -d --force-recreate --wait
compose_operativo logs --tail=100
```

Aplica la recuperación según el servicio y revisa los conteos de Athena y las claves en S3. En ejecución nativa, corre el mismo `npm run export:s3` desde el directorio del servicio, con el `DB_PATH` de la base existente y la configuración vigente.

| Servicio | Recuperación |
| --- | --- |
| Estudiantes | `compose_operativo exec -T estudiantes npm run export:s3` repone el padrón mínimo con las mismas claves. |
| Validación universitaria | Revisa el fallo en logs y registra el hueco de auditoría. La SQLite conserva el estado actual y el contrato carece de reconstrucción de los eventos fallidos. |
| Menús | `compose_operativo exec -T menus npm run export:s3 -- AAAA-MM-DD` reintenta la foto de cierre tras terminar reservas y compensaciones de esa fecha. Un alta fallida queda como hueco. El ranking puede usar el cierre y la consulta de cupos excluye el menú. |
| Pedidos | `compose_operativo exec -T pedidos npm run export:s3` repone las entregas con sus claves estables. Usa la consulta de pedidos sin menú para detectar faltantes de referencia. |

Tras un reinicio o renovación, confirma la salud de los cuatro servicios, los parámetros efectivos y la persistencia de los registros en sus volúmenes. Comprueba la siguiente escritura autorizada en S3 y la lectura del mismo dataset en Athena. Para probar las cuatro escrituras con datos ficticios, usa un proyecto y dataset de verificación separados.
