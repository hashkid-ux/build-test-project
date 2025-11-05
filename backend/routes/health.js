'use strict';

const express = require('express');

const router = express.Router();

let serviceState = 'healthy';
let startTime = Date.now();

const schemas = {
  get: {},
  post: {
    type: 'object',
    required: ['service', 'status'],
    properties: {
      service: { type: 'string', minLength: 1, maxLength: 64 },
      status: { type: 'string', enum: ['ok', 'degraded', 'down'] },
      version: { type: 'string', maxLength: 64 },
      details: { type: 'object', maxProperties: 20, additionalProperties: true }
    },
    additionalProperties: false
  },
  put: {
    type: 'object',
    required: ['status'],
    properties: {
      status: { type: 'string', enum: ['ok', 'degraded', 'down'] },
      note: { type: 'string', maxLength: 256 }
    },
    additionalProperties: false
  },
  delete: {}
};

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validate(schema) {
  return (req, res, next) => {
    try {
      if (Object.keys(schema).length === 0) {
        req.validatedBody = {};
        return next();
      }
      const body = req.body;
      if (!isObject(body)) {
        return res.status(400).json({
          error: 'InvalidRequest',
          message: 'Request body must be a JSON object'
        });
      }
      if (schema.required) {
        for (const key of schema.required) {
          if (!(key in body)) {
            return res.status(400).json({
              error: 'ValidationError',
              message: `Missing required field: ${key}`
            });
          }
        }
      }
      for (const key of Object.keys(body)) {
        if (schema.properties && !(key in schema.properties)) {
          if (schema.additionalProperties === false) {
            return res.status(400).json({
              error: 'ValidationError',
              message: `Unsupported field: ${key}`
            });
          }
        }
      }
      if (schema.properties) {
        for (const [key, rules] of Object.entries(schema.properties)) {
          if (!(key in body)) continue;
          const val = body[key];
          if (rules.type === 'string') {
            if (typeof val !== 'string') {
              return res.status(400).json({
                error: 'ValidationError',
                message: `Field "${key}" must be a string`
              });
            }
            if (typeof rules.minLength === 'number' && val.length < rules.minLength) {
              return res.status(400).json({
                error: 'ValidationError',
                message: `Field "${key}" must be at least ${rules.minLength} characters`
              });
            }
            if (typeof rules.maxLength === 'number' && val.length > rules.maxLength) {
              return res.status(400).json({
                error: 'ValidationError',
                message: `Field "${key}" must be at most ${rules.maxLength} characters`
              });
            }
            if (rules.enum && !rules.enum.includes(val)) {
              return res.status(400).json({
                error: 'ValidationError',
                message: `Field "${key}" must be one of: ${rules.enum.join(', ')}`
              });
            }
          } else if (rules.type === 'object') {
            if (!isObject(val)) {
              return res.status(400).json({
                error: 'ValidationError',
                message: `Field "${key}" must be an object`
              });
            }
            if (typeof rules.maxProperties === 'number' && Object.keys(val).length > rules.maxProperties) {
              return res.status(400).json({
                error: 'ValidationError',
                message: `Field "${key}" must have at most ${rules.maxProperties} properties`
              });
            }
          }
        }
      }
      req.validatedBody = body;
      next();
    } catch (err) {
      return res.status(400).json({
        error: 'ValidationError',
        message: 'Invalid request payload'
      });
    }
  };
}

/**
 * GET /health
 * Basic liveness/readiness probe for the service.
 */
router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({
    status: serviceState,
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    timestamp: new Date().toISOString(),
    service: 'example-service',
    version: process.env.npm_package_version || '0.0.0'
  });
});

/**
 * POST /health
 * Accepts and logs a health report without mutating server state.
 */
router.post('/', validate(schemas.post), (req, res) => {
  const body = req.validatedBody || {};
  const id = Math.random().toString(36).slice(2, 10);
  console.info('[health] Report received:', { id, ...body });
  res.status(202).json({
    accepted: true,
    reportId: id,
    received: {
      service: body.service,
      status: body.status,
      version: body.version || null,
      details: body.details || null
    },
    timestamp: new Date().toISOString()
  });
});

/**
 * PUT /health
 * Updates the service's current health state.
 */
router.put('/', validate(schemas.put), (req, res) => {
  const body = req.validatedBody || {};
  serviceState = body.status;
  const response = {
    status: serviceState,
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    timestamp: new Date().toISOString()
  };
  if (body.note) response.note = body.note;
  res.status(200).json(response);
});

/**
 * DELETE /health
 * Simulates a graceful shutdown of the service.
 */
router.delete('/', validate(schemas.delete), (req, res) => {
  serviceState = 'shutting_down';
  console.info('[health] Graceful shutdown initiated');
  res.status(202).json({
    status: 'shutting_down',
    message: 'Shutdown scheduled',
    timestamp: new Date().toISOString()
  });
  setTimeout(() => {
    console.info('[health] Service process exiting');
    process.exit(0);
  }, 500).unref();
});

router.use((req, res, next) => {
  res.status(404).json({
    error: 'NotFound',
    message: 'Health route not found'
  });
});

router.use((err, req, res, next) => {
  console.error('[health] Unexpected error:', err && err.stack ? err.stack : err);
  res.status(500).json({
    error: 'InternalServerError',
    message: 'An unexpected error occurred'
  });
});

module.exports = router;