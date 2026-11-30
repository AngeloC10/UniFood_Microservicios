# Microservicio de Estudiantes - UniFood

Responsable: **Jose Leonardo Cruz Gonzales**  
Puerto por defecto: `3001`  
Runtime: Node.js 24 (`node:24-alpine`)  
Persistencia: SQLite (`node:sqlite` nativo)  
Integración Cloud: **Amazon S3 (Data Lake)** & **Amazon Athena** (según `Plan_AWS_UniFood_Prompts.md`)

---

## 1. Descripción

Este microservicio gestiona el registro y consulta de los datos de estudiantes universitarios para el sistema **UniFood**. Cuando se encuentra activada la exportación analítica, envía una proyección mínima y segura de los registros a un **Data Lake en Amazon S3** bajo claves estables, permitiendo consultas analíticas serverless con **Amazon Athena** sin duplicar datos ni exponer información personal.

---

## 2. Variables de entorno

| Variable | Descripción | Valor por defecto / Requisito |
|---|---|---|
| `PORT` | Puerto HTTP donde escucha el servicio | `3001` |
| `DB_PATH` | Ruta absoluta o relativa del archivo SQLite | `/app/data/estudiantes.sqlite` (Docker) o `data/estudiantes.sqlite` (local) |
| `UNIFOOD_S3_ENABLED` | Activa la exportación a S3 (`true` / `false`) | `false` (desactivado por defecto) |
| `S3_BUCKET_NAME` | Nombre del bucket central en Amazon S3 | Obligatorio si `UNIFOOD_S3_ENABLED=true` |
| `UNIFOOD_DATASET_ID` | Identificador de la pila (`^[a-z0-9][a-z0-9-]{0,62}$`) | Obligatorio si `UNIFOOD_S3_ENABLED=true` (ej. `dev-local-01`) |
| `AWS_REGION` | Región de AWS para el cliente S3 | `us-east-1` |

---

## 3. Contratos de la API

### 3.1 Verificación de Salud
* **Ruta:** `GET /health`
* **Código de respuesta:** `200 OK`
* **Cuerpo:** `{"status":"ok"}`

### 3.2 Registro de Estudiante
* **Ruta:** `POST /estudiantes`
* **Cabecera:** `Content-Type: application/json`
* **Cuerpo de solicitud (JSON):**
  ```json
  {
    "nombres": "Jose Leonardo",
    "apellidos": "Cruz Gonzales",
    "universidad": "Universidad Continental",
    "codigoUniversitario": "U20261001"
  }
  ```
* **Comportamiento:**
  1. Valida campos obligatorios (`400 Bad Request` ante campos vacíos o faltantes).
  2. Valida duplicados de código universitario (`409 Conflict`).
  3. Inserta el estudiante en la base local SQLite.
  4. Si `UNIFOOD_S3_ENABLED=true`, exporta la **proyección mínima** a Amazon S3 con límite de 3 segundos mediante `AbortSignal`. Si S3 falla o agota el tiempo, el error se registra sin afectar la respuesta HTTP `201`.
* **Respuesta exitosa:** `201 Created` con los datos del estudiante:
  ```json
  {
    "id": 1,
    "nombres": "Jose Leonardo",
    "apellidos": "Cruz Gonzales",
    "universidad": "Universidad Continental",
    "codigoUniversitario": "U20261001"
  }
  ```

### 3.3 Consulta de Estudiante por ID
* **Ruta:** `GET /estudiantes/:id`
* **Códigos de respuesta:**
  * `200 OK`: Devuelve los datos del estudiante.
  * `404 Not Found`: Si el estudiante no existe o el ID es inválido.

---

## 4. Contrato de Exportación hacia Amazon S3

* **Clave estable:** `estudiantes/<dataset_id>/<id>.json`
* **Contenido (Proyección mínima y privacidad de datos):**
  El JSON publicado en S3 contiene únicamente identificadores no sensibles para análisis estadístico (omite `nombres`, `apellidos` y `codigoUniversitario`):
  ```json
  {"dataset_id":"dev-local-01","id":1,"universidad":"Universidad Continental"}
  ```
  *(Serializado en una línea compacto y finalizado en salto de línea `\n`)*.
* **Idempotencia:** Al utilizar la clave estable `<id>.json`, las ejecuciones repetidas de volcados sustituyen el objeto sin duplicar registros en las consultas de Athena.

---

## 5. Script CLI de Volcado: `npm run export:s3`

Permite recorrer el padrón existente de la base SQLite del servicio y exportarlo a S3:

```bash
# 1. Configurar variables de activación
export UNIFOOD_S3_ENABLED=true
export S3_BUCKET_NAME=unifood-datalake-test-2026
export UNIFOOD_DATASET_ID=pila-estudiantes-01
export AWS_REGION=us-east-1

# 2. Ejecutar el volcado
npm run export:s3
```

* Abre la base SQLite existente en **modo lectura** (`readOnly: true`), evitando crear bases vacías por error si el archivo no existe.
* Cierra adecuadamente la conexión al finalizar.
* Termina con código `0` en caso de éxito total, o `1` ante fallos o configuración inválida.

---

## 6. Pruebas Automatizadas

Ejecución de pruebas nativas de Node 24 con cliente S3 inyectado (sin red ni dependencias externas):

```bash
npm test
```
