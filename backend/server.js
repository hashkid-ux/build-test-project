import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';

import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { connectDatabase } from './config/database.js';
import { jwt } from './utils/jwt.js';
import { bcrypt } from './utils/bcrypt.js';

dotenv.config();

const app = express();

// Security and utility middleware
app.disable('x-powered-by');
app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      const allowed = (process.env.CORS_ORIGINS || '*')
        .split(',')
        .map((o) => o.trim());
      if (!origin || allowed.includes('*') || allowed.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Body parsers with size limits
app.use(express.json({ limit: '1mb' }));
app.use(
  express.urlencoded({
    extended: false,
    limit: '1mb',
  })
);

// Health check (no auth)
app.use('/health', healthRouter);

// Rate limiting for auth routes to mitigate brute force
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (process.env.AUTH_RATE_LIMIT && Number(process.env.AUTH_RATE_LIMIT)) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});
app.use('/api/auth', authLimiter, authRouter);

// 404 handler for unknown routes
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// Global error handler
app.use(errorHandler);

// Start server after DB is ready
const PORT = Number(process.env.PORT || 3000);
const server = app.listen(PORT, async () => {
  try {
    await connectDatabase();
    console.log(`API server listening on port ${PORT}`);
  } catch (err) {
    console.error('Failed to connect to database:', err);
    process.exit(1);
  }
});

// Graceful shutdown
const shutdown = (signal) => {
  console.log(`${signal} received. Starting graceful shutdown...`);
  server.close((err) => {
    if (err) {
      console.error('Error closing server:', err);
      process.exit(1);
    }
    console.log('HTTP server closed.');
    // Optional: Prisma client will close its connection when the process exits.
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  // Allow time for logs to flush before shutdown
  setTimeout(() => process.exit(1), 500);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  setTimeout(() => process.exit(1), 500);
});

// Expose utilities for route/controller modules if needed
app.set('utils', { jwt, bcrypt });

export default app;