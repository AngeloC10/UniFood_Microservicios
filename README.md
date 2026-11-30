# UniFood

UniFood permite a estudiantes universitarios de Cusco reservar almuerzos con anticipación. Es un proyecto académico del curso de Cloud Computing de la Universidad Continental.

El proyecto reúne cuatro servicios. Primero se registra al estudiante, luego se revisa su carné de forma manual, se publica el menú y se reserva un cupo. El pedido pasa de pendiente a listo y finalmente a entregado. Cada servicio conserva sus datos en SQLite.

## Integrantes y aportes

| Integrante | Aporte |
| --- | --- |
| Angelo Ccama Condori | Coordinó la integración del equipo, configuró S3 y Athena, preparó las consultas y comprobó el flujo completo en AWS. |
| Jose Leonardo Cruz Gonzales | Implementó el registro de estudiantes y la exportación a S3 de altas y registros existentes, con los campos necesarios para los reportes. |
| Nahun Jose Saldivar Zamora | Implementó la validación universitaria manual y el registro en S3 de las decisiones de aprobación o rechazo. |
| Axel Rolando Nunez Enriquez | Implementó el registro y control de cupos de los menús y su exportación a S3 al alta y al cierre. |
| Alexander Villa Andia | Implementó las reservas y sus cambios de estado, además de la exportación a S3 de los pedidos entregados y su historial. |

## Integración con AWS

- **Amazon S3** guarda los archivos que generan los cuatro servicios. Hay una carpeta para estudiantes, otra para validaciones, otra para menús y otra para pedidos.
- **Amazon Athena** consulta los archivos de S3 para contar registros, ver qué menús tuvieron más pedidos entregados y revisar las decisiones de validación y los cupos consumidos.

La conexión se verificó con recursos reales de AWS y datos ficticios. En Athena se comprobaron **9 estudiantes, 9 decisiones de validación, 8 registros de menús y 10 pedidos entregados**. Los 8 registros corresponden a 4 menús con una foto al alta y otra al cierre. El lote de validaciones incluyó 7 aprobaciones y 2 rechazos.

[Cronología de la verificación y capturas de S3 y Athena](evidencias/README.md)

## Ejecutar el proyecto

Con Docker Compose instalado, ejecuta desde la raíz del repositorio:

```bash
docker compose up -d --build --wait
docker compose ps
```

| Servicio | Puerto |
| --- | --- |
| Estudiantes | `3001` |
| Validación universitaria | `3002` |
| Menús | `3003` |
| Pedidos | `3004` |

Puedes ejecutar el proyecto localmente con la exportación a AWS desactivada. Para conectarlo a AWS, sigue la guía de configuración y usa las credenciales de tu propia sesión.

- [Configuración de S3 y Athena](docs/aws/README.md)
- [Consultas de reportes](docs/aws/reportes.sql)
- [Rutas y datos de los servicios](docs/contratos-api.md)
- [Pruebas e integración local](docs/integracion-final.md)
