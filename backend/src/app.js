require('dotenv').config(); // Init 
process.env.NODE_ENV ||= 'production';
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const swaggerUI = require('swagger-ui-express');
const openApiConfigration = require('./docs/swagger');
const { dbConnectMySql } = require('./config/mysql');

const app = express();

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

// ─── Rutas ────────────────────────────────────────────────────────────────────
app.use('/api', require('./routes'));

// ─── Documentación Swagger ────────────────────────────────────────────────────
app.use('/documentation', swaggerUI.serve, swaggerUI.setup(openApiConfigration));

// ─── Servidor ─────────────────────────────────────────────────────────────────
const port = process.env.PORT || 3000;
const host = process.env.HOST || 'localhost';

app.listen(port, host, function (err) {
  if (err) return console.error(err);
  console.log(`Servidor escuchando en http://${host}:${port}`);
});

// ─── Base de datos ────────────────────────────────────────────────────────────
dbConnectMySql();
