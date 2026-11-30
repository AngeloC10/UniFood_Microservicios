# Evidencias de la integración con AWS

La verificación del 30 de noviembre de 2026 usó datos ficticios en `unifood-verificacion-01`. Los cuatro servicios guardaron datos en Amazon S3 y Athena los consultó desde la consola de AWS.

1. [Carpetas del bucket en S3](01-s3-carpetas.png). Se ven las cuatro áreas de datos de UniFood y la carpeta de resultados de Athena.
2. [Archivos de estudiantes en S3](02-s3-archivos-estudiantes.png). Se ven los nueve archivos del conjunto de verificación.
3. [Base de datos en Athena](03-athena-base-de-datos.png). La consola muestra la base `unifood_analytics_db` y sus cuatro tablas.
4. [Configuración de las tablas en Athena](04-athena-tablas.png). Se ve cómo las tablas se conectan con los archivos de S3.
5. [Conteo de registros en Athena](05-athena-resultados.png). La consulta devolvió 9 estudiantes, 9 decisiones de validación, 8 registros de menús y 10 pedidos entregados. Los 8 registros corresponden a 4 menús con una foto al alta y otra al cierre.
