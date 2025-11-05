"use strict";

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const prisma = new PrismaClient();

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "1h";
const BCRYPT_SALT_ROUNDS = Number(process.env.BCRYPT_SALT_ROUNDS || 12);

function sanitizeUserForResponse(user) {
  if (!user) return null;
  const { id, name, email, createdAt, updatedAt } = user;
  return { id, name, email, createdAt, updatedAt };
}

function validateEmailFormat(email) {
  if (typeof email !== "string") return false;
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email.trim());
}

function validatePassword(password) {
  if (typeof password !== "string") return false;
  const trimmed = password.trim();
  return trimmed.length >= 8;
}

function createToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

function buildError(res, status, message) {
  return res.status(status).json({ success: false, error: { message } });
}

/**
 * POST /auth/register
 * Register a new user.
 * @param {import("express").Request} req - Express Request object.
 * @param {import("express").Response} res - Express Response object.
 * @returns {Promise<void>}
 */
async function register(req, res) {
  try {
    const { name, email, password } = req.body || {};

    if (!name || typeof name !== "string" || name.trim().length === 0) {
      return buildError(res, 400, "Name is required.");
    }
    if (!validateEmailFormat(email)) {
      return buildError(res, 400, "Invalid email format.");
    }
    if (!validatePassword(password)) {
      return buildError(
        res,
        400,
        "Password must be at least 8 characters long."
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    if (existing) {
      return buildError(res, 409, "Email is already registered.");
    }

    const passwordHash = await bcrypt.hash(password.trim(), BCRYPT_SALT_ROUNDS);

    const user = await prisma.user.create({
      data: {
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
      },
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return res.status(201).json({
      success: true,
      data: { user: sanitizeUserForResponse(user) },
    });
  } catch (error) {
    if (error && error.code === "P2002") {
      return buildError(res, 409, "Email is already registered.");
    }
    return buildError(res, 500, "Internal server error.");
  }
}

/**
 * POST /auth/login
 * Authenticate user and return a JWT.
 * @param {import("express").Request} req - Express Request object.
 * @param {import("express").Response} res - Express Response object.
 * @returns {Promise<void>}
 */
async function login(req, res) {
  try {
    const { email, password } = req.body || {};

    if (!validateEmailFormat(email)) {
      return buildError(res, 400, "Invalid email format.");
    }
    if (!password || typeof password !== "string" || password.trim().length === 0) {
      return buildError(res, 400, "Password is required.");
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      return buildError(res, 401, "Invalid credentials.");
    }

    const ok = await bcrypt.compare(password.trim(), user.passwordHash);
    if (!ok) {
      return buildError(res, 401, "Invalid credentials.");
    }

    const token = createToken({ sub: user.id, email: user.email });

    return res.status(200).json({
      success: true,
      data: {
        token,
        tokenType: "Bearer",
        expiresIn: JWT_EXPIRES_IN,
        user: sanitizeUserForResponse(user),
      },
    });
  } catch (error) {
    return buildError(res, 500, "Internal server error.");
  }
}

module.exports = { register, login };