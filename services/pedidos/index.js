const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const { createS3Exporter, readConfig } = require('./src/s3Exporter');

const PORT = process.env.PORT || 3004;
const ESTUDIANTES_URL = process.env.ESTUDIANTES_URL || 'http://localhost:3001';
const VALIDACIONES_URL = process.env.VALIDACIONES_URL || 'http://localhost:3002';
const MENUS_URL = process.env.MENUS_URL || 'http://localhost:3003';
const HTTP_TIMEOUT_MS = 3000;
const DEFAULT_DB_PATH = path.join(__dirname, 'pedidos.sqlite');
const consultar = (url, options = {}) => fetch(url, {
  ...options, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
});

function openDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  const dbDir = path.dirname(dbPath);
  if (dbPath !== ':memory:' && !fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
  return new sqlite3.Database(dbPath, (err) => {
    if (err) console.error('Error al conectar a SQLite:', err.message);
    else console.log(`Conectado a BD SQLite en ${dbPath}`);
  });
}

function createApp({ database = openDatabase(), exporter = { enabled: false, async exportPedido() {} } } = {}) {
  const app = express();
  const db = database;
  app.use(cors());
  app.use(express.json());

  app.ready = new Promise((resolve, reject) => {
    db.run(`
      CREATE TABLE IF NOT EXISTS pedidos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        estudianteId INTEGER NOT NULL,
        menuId INTEGER NOT NULL,
        estado TEXT NOT NULL CHECK(estado IN ('PENDIENTE', 'LISTO', 'ENTREGADO')),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, (err) => err ? reject(err) : resolve());
  });
  app.closeDb = () => new Promise((resolve, reject) => db.close((err) => err ? reject(err) : resolve()));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.post('/pedidos', async (req, res) => {
    const { estudianteId, menuId } = req.body || {};

    if (!Number.isSafeInteger(estudianteId) || estudianteId <= 0 ||
        !Number.isSafeInteger(menuId) || menuId <= 0) {
      return res.status(400).json({ error: 'VAL_ERROR', message: 'estudianteId y menuId deben ser enteros positivos' });
    }

    try {
      const resEstudiante = await consultar(`${ESTUDIANTES_URL}/estudiantes/${estudianteId}`);
      if (resEstudiante.status === 404) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'El estudiante no existe' });
      }
      if (!resEstudiante.ok) {
        return res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Error en servicio de estudiantes' });
      }

      const resValidacion = await consultar(`${VALIDACIONES_URL}/validaciones/estudiantes/${estudianteId}`);
      if (resValidacion.status === 404) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Estudiante no tiene solicitud de validación' });
      }
      if (resValidacion.ok) {
        const validacion = await resValidacion.json();
        if (validacion.estado !== 'APROBADO') {
          return res.status(403).json({ error: 'FORBIDDEN', message: `Validación no aprobada (Estado: ${validacion.estado})` });
        }
      } else {
        return res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Error en servicio de validación' });
      }

      const resCupo = await consultar(`${MENUS_URL}/menus/${menuId}/reservar-cupo`, { method: 'POST' });
      if (resCupo.status === 409) {
        return res.status(409).json({ error: 'CONFLICT', message: 'El menú no cuenta con cupos disponibles' });
      }
      if (resCupo.status === 404) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'El menú no existe' });
      }
      if (!resCupo.ok) {
        return res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Error al reservar cupo' });
      }

      const sql = `INSERT INTO pedidos (estudianteId, menuId, estado) VALUES (?, ?, 'PENDIENTE')`;
      db.run(sql, [estudianteId, menuId], async function (err) {
        if (err) {
          try {
            const devolucion = await consultar(`${MENUS_URL}/menus/${menuId}/devolver-cupo`, { method: 'POST' });
            if (!devolucion.ok) throw new Error(`HTTP ${devolucion.status}`);
          } catch (error) {
            console.error(`No se pudo devolver el cupo del menú ${menuId}:`, error.message);
          }
          return res.status(500).json({ error: 'DB_ERROR', message: 'Error al guardar el pedido' });
        }

        res.status(201).json({
          id: this.lastID,
          estudianteId,
          menuId,
          estado: 'PENDIENTE'
        });
      });
    } catch (error) {
      res.status(503).json({ error: 'SERVICE_UNAVAILABLE', message: 'Error de conexión interna' });
    }
  });

  app.get('/pedidos/:id', (req, res) => {
    const { id } = req.params;
    db.get(`SELECT * FROM pedidos WHERE id = ?`, [id], (err, row) => {
      if (err) return res.status(500).json({ error: 'DB_ERROR', message: err.message });
      if (!row) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pedido no encontrado' });
      res.json(row);
    });
  });

  app.patch('/pedidos/:id', (req, res) => {
    const { id } = req.params;
    const { estado } = req.body || {};

    if (!['LISTO', 'ENTREGADO'].includes(estado)) {
      return res.status(400).json({ error: 'VAL_ERROR', message: 'El estado solo puede cambiar a LISTO o ENTREGADO' });
    }

    db.get(`SELECT id, estudianteId, menuId, estado, created_at FROM pedidos WHERE id = ?`, [id], (err, row) => {
      if (err) return res.status(500).json({ error: 'DB_ERROR', message: err.message });
      if (!row) return res.status(404).json({ error: 'NOT_FOUND', message: 'Pedido no encontrado' });

      const estadoActual = row.estado;
      if (estadoActual === 'PENDIENTE' && estado !== 'LISTO') {
        return res.status(400).json({ error: 'VAL_ERROR', message: 'Un pedido PENDIENTE solo puede pasar a LISTO' });
      }
      if (estadoActual === 'LISTO' && estado !== 'ENTREGADO') {
        return res.status(400).json({ error: 'VAL_ERROR', message: 'Un pedido LISTO solo puede pasar a ENTREGADO' });
      }
      if (estadoActual === 'ENTREGADO') {
        return res.status(400).json({ error: 'VAL_ERROR', message: 'El pedido ya fue entregado' });
      }

      db.run(`UPDATE pedidos SET estado = ? WHERE id = ? AND estado = ?`, [estado, id, estadoActual], function (err) {
        if (err) return res.status(500).json({ error: 'DB_ERROR', message: err.message });
        if (this.changes === 0) return res.status(409).json({ error: 'CONFLICT', message: 'El estado del pedido cambió; vuelva a consultarlo' });

        const respond = async () => {
          if (estado === 'ENTREGADO' && exporter.enabled) {
            try {
              await exporter.exportPedido({ ...row, estado });
            } catch (error) {
              if (error.message === 'created_at inválido') {
                console.error('No se exportó un pedido entregado porque created_at es inválido.');
              } else {
                console.error(`No se pudo exportar un pedido a S3 (${error.name || 'Error'}).`);
              }
            }
          }
          res.json({ id: Number(id), estado });
        };
        void respond();
      });
    });
  });

  app.use((err, _req, res, _next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    res.status(status).json({ error: status === 500 ? 'ERROR_INTERNO' : 'VAL_ERROR', message: status === 500 ? 'Error interno del servidor' : 'Cuerpo JSON inválido' });
  });

  return app;
}

const isServiceEntrypoint = require.main === module ||
  require.main?.filename === path.join(__dirname, 'src', 'index.js');
const runtimeConfig = isServiceEntrypoint ? readConfig() : { enabled: false };
const app = createApp({ exporter: createS3Exporter({ config: runtimeConfig }) });

if (isServiceEntrypoint) {
  app.ready.then(() => app.listen(PORT, '0.0.0.0', () => {
    console.log(`Microservicio de Pedidos corriendo en el puerto ${PORT}`);
  })).catch((err) => {
    console.error('No se pudo inicializar Pedidos:', err.message);
    process.exit(1);
  });
}

app.createApp = createApp;
app.openDatabase = openDatabase;
module.exports = app;
