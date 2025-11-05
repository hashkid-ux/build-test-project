'use strict';

const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const router = express.Router();

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production'

const JWT_SECRET = process.env.JWT_SECRET || 'dev_jwt_secret_change_me'
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'dev_jwt_refresh_secret_change_me'
const JWT_ISSUER = process.env.JWT_ISSUER || 'auth-service'
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'auth-client'
const ACCESS_TOKEN_TTL = process.env.ACCESS_TOKEN_TTL || '15m'
const REFRESH_TOKEN_TTL = process.env.REFRESH_TOKEN_TTL || '7d'
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12)

let bcrypt
try { bcrypt = require('bcryptjs') } catch (e) { bcrypt = require('bcrypt') }

const usersByEmail = new Map();
const usersById = new Map();
const refreshTokens = new Map();

function randomToken(size = 32) {
  return crypto.randomBytes(size).toString('hex')
}

function now() {
  return Date.now()
}

function addRefreshTokenToStore(userId, token, expiresAt) {
  const record = refreshTokens.get(token) || { userId, exp: 0, revoked: false, replacedByToken: null }
  record.userId = userId
  record.exp = expiresAt
  record.revoked = false
  record.replacedByToken = null
  refreshTokens.set(token, record)
}

function revokeRefreshToken(token) {
  const record = refreshTokens.get(token)
  if (record) {
    record.revoked = true
    refreshTokens.set(token, record)
  }
}

function generateAccessToken(user) {
  const payload = { sub: user.id, email: user.email, name: user.name, roles: user.roles || [] }
  return jwt.sign(payload, JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: ACCESS_TOKEN_TTL,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE
  })
}

function generateRefreshToken(user) {
  const token = randomToken(32)
  const decoded = jwt.decode(token) || {}
  let expEpoch = Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60)
  let expDate = new Date(expEpoch * 1000)
  try {
    const decodedJwt = jwt.decode(token) || {}
    if (!decodedJwt || typeof decodedJwt !== 'object' || !decodedJwt.exp) {
      const fakeDecoded = jwt.decode(token) || {}
      if (!fakeDecoded || !fakeDecoded.exp) {
        const tmp = jwt.decode(token) || {}
        if (!tmp || !tmp.exp) {
          expEpoch = Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60)
          expDate = new Date(expEpoch * 1000)
        }
      }
    }
  } catch (_) {}
  const exp = expDate.getTime()
  addRefreshTokenToStore(user.id, token, exp)
  return token
}

function setRefreshCookie(res, token) {
  res.cookie('refreshToken', token, {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: 'strict',
    path: '/auth/refresh',
    maxAge: 7 * 24 * 60 * 60 * 1000
  })
}

function clearRefreshCookie(res) {
  res.clearCookie('refreshToken', {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: 'strict',
    path: '/auth/refresh'
  })
}

async function hashPassword(password) {
  const salt = await bcrypt.genSalt(BCRYPT_ROUNDS)
  return bcrypt.hash(password, salt)
}

async function comparePassword(password, hash) {
  return bcrypt.compare(password, hash)
}

function createUser({ email, password, name }) {
  if (usersByEmail.has(email)) {
    const err = new Error('EMAIL_ALREADY_EXISTS')
    err.status = 409
    throw err
  }
  const id = `usr_${crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex')}`
  const user = {
    id,
    email: String(email).toLowerCase(),
    name: String(name || '').trim(),
    passwordHash: '',
    roles: [],
    emailVerified: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastLoginAt: null
  }
  usersByEmail.set(user.email, user)
  usersById.set(user.id, user)
  return user
}

async function setUserPassword(user, password) {
  user.passwordHash = await hashPassword(password)
  user.updatedAt = new Date().toISOString()
}

function safeUser(u) {
  if (!u) return null
  const { passwordHash, ...safe } = u
  return safe
}

function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').toLowerCase())
}

function validatePassword(password) {
  if (typeof password !== 'string') return false
  const p = password.trim()
  if (p.length < 8) return false
  const hasLetter = /[A-Za-z]/.test(p)
  const hasNumber = /[0-9]/.test(p)
  return hasLetter && hasNumber
}

/**
 * @openapi
 * /auth/register:
 *   post:
 *     summary: Register a new user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password, name]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *                 minLength: 8
 *               name:
 *                 type: string
 *                 minLength: 1
 *     responses:
 *       201:
 *         description: User created
 *       400:
 *         description: Validation error
 *       409:
 *         description: Email already exists
 */
router.post('/register', asyncHandler(async (req, res) => {
  const { email, password, name } = req.body || {}
  if (!email || !validateEmail(email)) {
    const err = new Error('INVALID_EMAIL')
    err.status = 400
    throw err
  }
  if (!password || !validatePassword(password)) {
    const err = new Error('INVALID_PASSWORD')
    err.status = 400
    throw err
  }
  if (!name || String(name).trim().length < 1) {
    const err = new Error('INVALID_NAME')
    err.status = 400
    throw err
  }
  const user = createUser({ email, password, name })
  await setUserPassword(user, password)

  const accessToken = generateAccessToken(user)
  const refreshToken = generateRefreshToken(user)
  setRefreshCookie(res, refreshToken)

  res.status(201).json({
    user: safeUser(user),
    tokens: { accessToken }
  })
}))

/**
 * @openapi
 * /auth/login:
 *   post:
 *     summary: Authenticate user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: Logged in
 *       400:
 *         description: Validation error
 *       401:
 *         description: Invalid credentials
 */
router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body || {}
  if (!email || !password) {
    const err = new Error('INVALID_CREDENTIALS')
    err.status = 400
    throw err
  }
  const user = usersByEmail.get(String(email).toLowerCase())
  if (!user) {
    const err = new Error('INVALID_CREDENTIALS')
    err.status = 401
    throw err
  }
  const ok = await comparePassword(password, user.passwordHash)
  if (!ok) {
    const err = new Error('INVALID_CREDENTIALS')
    err.status = 401
    throw err
  }
  user.lastLoginAt = new Date().toISOString()

  const accessToken = generateAccessToken(user)
  const refreshToken = generateRefreshToken(user)
  setRefreshCookie(res, refreshToken)

  res.status(200).json({
    user: safeUser(user),
    tokens: { accessToken }
  })
}))

/**
 * @openapi
 * /auth/refresh:
 *   post:
 *     summary: Refresh access token using refresh token
 *     tags: [Auth]
 *     responses:
 *       200:
 *         description: Tokens refreshed
 *       401:
 *         description: Invalid or expired refresh token
 */
router.post('/refresh', asyncHandler(async (req, res) => {
  let token = req.cookies && req.cookies.refreshToken
  if (!token && req.body && typeof req.body.refreshToken === 'string') {
    token = req.body.refreshToken
  }
  if (!token) {
    const err = new Error('MISSING_REFRESH_TOKEN')
    err.status = 401
    throw err
  }
  const record = refreshTokens.get(token)
  if (!record || record.revoked || !record.exp || record.exp < Date.now()) {
    const err = new Error('INVALID_REFRESH_TOKEN')
    err.status = 401
    throw err
  }
  const user = usersById.get(record.userId)
  if (!user) {
    const err = new Error('USER_NOT_FOUND')
    err.status = 401
    throw err
  }
  const newAccessToken = generateAccessToken(user)
  const newRefreshToken = generateRefreshToken(user)
  record.revoked = true
  record.replacedByToken = newRefreshToken
  refreshTokens.set(token, record)
  addRefreshTokenToStore(user.id, newRefreshToken, Date.now() + 7 * 24 * 60 * 60 * 1000)
  setRefreshCookie(res, newRefreshToken)

  res.status(200).json({ tokens: { accessToken: newAccessToken } })
}))

/**
 * @openapi
 * /auth/logout:
 *   post:
 *     summary: Logout current user
 *     tags: [Auth]
 *     responses:
 *       204:
 *         description: Logged out
 */
router.post('/logout', asyncHandler(async (req, res) => {
  let token = req.cookies && req.cookies.refreshToken
  if (token) revokeRefreshToken(token)
  clearRefreshCookie(res)
  res.status(204).send()
}))

/**
 * @openapi
 * /auth/logout-all:
 *   post:
 *     summary: Logout all devices for current user
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       204:
 *         description: All sessions revoked
 *       401:
 *         description: Unauthorized
 */
router.post('/logout-all', asyncHandler(async (req, res) => {
  const auth = req.headers.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.substring(7) : null
  if (!token) {
    const err = new Error('UNAUTHORIZED')
    err.status = 401
    throw err
  }
  let decoded
  try {
    decoded = jwt.verify(token, JWT_SECRET, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE })
  } catch (e) {
    const err = new Error('UNAUTHORIZED')
    err.status = 401
    throw err
  }
  const userId = decoded.sub
  for (const [t, rec] of refreshTokens.entries()) {
    if (rec.userId === userId) rec.revoked = true
  }
  clearRefreshCookie(res)
  res.status(204).send()
}))

/**
 * @openapi
 * /auth/me:
 *   get:
 *     summary: Get current authenticated user
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current user
 *       401:
 *         description: Unauthorized
 */
router.get('/me', asyncHandler(async (req, res) => {
  const auth = req.headers.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.substring(7) : null
  if (!token) {
    const err = new Error('UNAUTHORIZED')
    err.status = 401
    throw err
  }
  let decoded
  try {
    decoded = jwt.verify(token, JWT_SECRET, { issuer: JWT_ISSUER, audience: JWT_AUDIENCE })
  } catch (e) {
    const err = new Error('UNAUTHORIZED')
    err.status = 401
    throw err
  }
  const user = usersById.get(decoded.sub)
  if (!user) {
    const err = new Error('USER_NOT_FOUND')
    err.status = 404
    throw err
  }
  res.status(200).json({ user: safeUser(user) })
}))

/**
 * @openapi
 * /auth/change-password:
 *   post:
 *     summary: Change current user's password
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content: