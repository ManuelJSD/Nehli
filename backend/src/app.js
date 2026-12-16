require('dotenv').config(); // Init 
process.env.NODE_ENV ||= 'production';
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const swaggerUI = require('swagger-ui-express');
const openApiConfigration = require('./docs/swagger');
const { sequelize, dbConnectMySql, mysqlHealth } = require('./config/mysql');

const activity = require('./utils/activityLog');
const activityStorage = require('./utils/activityStorage');
const activitySystem = require('./utils/activitySystem');
const app = express();
app.use(activity.observe);
let mysqlReady;
let revision;
try {
  const commit = fs.readFileSync(path.join(__dirname, '..', 'REVISION'), 'utf8').trim();
  if (/^[a-f0-9]{40}$/.test(commit)) revision = commit;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

// ─── Seguridad: CORS con whitelist ───────────────────────────────────────────
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(o => o.trim()).filter(origin => origin && origin !== '*')
  : ['http://localhost:4200'];

const corsOptions = {
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)),
  credentials: true,
  optionsSuccessStatus: 200
};

app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.includes(origin)) return res.sendStatus(403);
  next();
});
app.use(cors(corsOptions));

// ─── Seguridad: Headers HTTP ─────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// ─── Parseo de JSON ───────────────────────────────────────────────────────────
app.use('/api/video/editor', express.json({ limit: '1mb' }));
app.use('/api/stream/external-subtitle', express.json({ limit: '2mb' }));
app.use(express.json());

// ─── Seguridad: Rate Limiting global (anti-flood) ────────────────────────────
// Límite general para toda la API: 200 peticiones por IP / 15 minutos
const globalLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutos
  max: 1000, // Límite incrementado a 1000 peticiones por IP cada 5 minutos
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones. Inténtalo de nuevo más tarde.' },
});

app.use('/api', globalLimiter);

app.get('/api/health/ready', async (_req, res) => {
  const ready = await mysqlHealth();
  if (ready !== mysqlReady && (mysqlReady !== undefined || !ready)) {
    activity.record('nehli', ready ? 'info' : 'error', ready ? 'Conexión con MySQL recuperada.' : 'MySQL no responde.');
  }
  mysqlReady = ready;
  res.set('Cache-Control', 'no-store').status(ready ? 200 : 503)
    .json({ status: ready ? 'ready' : 'unavailable', mysql: ready ? 'up' : 'down', revision });
});

// ─── Rutas ────────────────────────────────────────────────────────────────────
app.use('/api', require('./routes'));

// ─── Documentación Swagger ────────────────────────────────────────────────────
app.use('/documentation', swaggerUI.serve, swaggerUI.setup(openApiConfigration));

// ─── Servidor ─────────────────────────────────────────────────────────────────
const port = process.env.PORT || 3000;
const host = process.env.HOST || 'localhost';

async function start() {
  await dbConnectMySql();
  await new Promise((resolve, reject) => {
    const server = app.listen(port, host, resolve);
    server.once('error', reject);
  });
  activity.record('nehli', 'info', 'Nehli ha arrancado.');
  activityStorage.start();
  activitySystem.start();
  console.log(`Servidor escuchando en http://${host}:${port}`);
}

start().catch(async error => {
  activity.record('nehli', 'error', 'Nehli no pudo arrancar.');
  console.error('Nehli no pudo arrancar:', error.code || error.name);
  process.exitCode = 1;
  await sequelize.close().catch(() => {});
});
