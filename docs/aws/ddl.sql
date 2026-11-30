CREATE DATABASE IF NOT EXISTS unifood_analytics_db;

CREATE EXTERNAL TABLE IF NOT EXISTS unifood_analytics_db.estudiantes (
  dataset_id STRING,
  id BIGINT,
  universidad STRING
)
ROW FORMAT SERDE 'org.apache.hive.hcatalog.data.JsonSerDe'
STORED AS TEXTFILE
LOCATION 's3://__S3_BUCKET__/estudiantes/';

CREATE EXTERNAL TABLE IF NOT EXISTS unifood_analytics_db.validaciones (
  dataset_id STRING,
  event_id STRING,
  id BIGINT,
  estudiante_id BIGINT,
  estado STRING,
  event_at STRING
)
ROW FORMAT SERDE 'org.apache.hive.hcatalog.data.JsonSerDe'
STORED AS TEXTFILE
LOCATION 's3://__S3_BUCKET__/validaciones/';

CREATE EXTERNAL TABLE IF NOT EXISTS unifood_analytics_db.menus (
  dataset_id STRING,
  id BIGINT,
  nombre STRING,
  precio DOUBLE,
  cupos BIGINT,
  fecha STRING,
  tipo_snapshot STRING
)
ROW FORMAT SERDE 'org.apache.hive.hcatalog.data.JsonSerDe'
STORED AS TEXTFILE
LOCATION 's3://__S3_BUCKET__/menus/';

CREATE EXTERNAL TABLE IF NOT EXISTS unifood_analytics_db.pedidos (
  dataset_id STRING,
  id BIGINT,
  estudiante_id BIGINT,
  menu_id BIGINT,
  estado STRING,
  created_at STRING
)
ROW FORMAT SERDE 'org.apache.hive.hcatalog.data.JsonSerDe'
STORED AS TEXTFILE
LOCATION 's3://__S3_BUCKET__/pedidos/';
