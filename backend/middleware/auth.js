'use strict';

const jwt = require('jsonwebtoken');
const createError = require('http-errors');

/**
 * @typedef {Object} JwtAuthOptions
 * @property {string|Buffer|function(string): (string|Buffer)} secret - Static secret, PEM public key (for RS256/ES256), or async function receiving `header` and returning the secret/public key.
 * @property {string|string[]} [algorithms] - Allowed algorithms. Defaults to ['HS256'].
 * @property {boolean|string|string[]} [passthrough=false] - If true, do not throw on missing/invalid token; req.user will be undefined.
 * @property {boolean} [cookie=false] - If true, attempt to read token from cookies.
 * @property {boolean} [cookieAuth=false] - If true, look for cookie named "authorization" (bearer token in cookie).
 * @property {string} [cookieName='authorization'] - Cookie name for `cookieAuth` mode.
 * @property {boolean} [extractTokenFromAuthHeader=true] - If true, extract token from Authorization: Bearer <token>.
 * @property {boolean} [extractTokenFromQuery=false] - If true, allow token from ?token=... (NOT recommended).
 * @property {boolean} [ignoreExpiration=false] - If true, ignore exp claim.
 * @property {number} [maxAge] - Max allowed age in seconds for JWT (iat).
 * @property {string|string[]} [issuer] - Enforce issuer(s).
 * @property {string|string[]} [audience] - Enforce audience(s).
 * @property {string} [subject] - Enforce subject.
 * @property {function(jwt.DecodedToken, string): boolean|Promise<boolean>} [isRevoked] - Optional async check for revoked tokens.
 * @property {string[]} [allowedOrigins] - If provided, CORS preflight checks. If missing/invalid origin, throws 403 (does not affect passthrough).
 * @property {boolean} [allowInvalidOrigin=false] - If true and origin is missing/invalid, continue instead of 403.
 * @property {boolean} [checkOriginOnly=false] - If true and allowedOrigins is set, only check origin and skip JWT verification.
 * @property {boolean} [cache=false] - If secret is a function, cache resolved secrets by kid in memory.
 * @property {number} [clockTolerance=5] - Leeway (seconds) for exp/nbf/iat clock skew tolerance.
 * @property {function(Request, string): string} [getToken] - Custom token extractor override. Must return the raw JWT string or undefined.
 * @property {string} [requestProperty='user'] - Property on `req` to set with the decoded token.
 */

/**
 * Create JWT authentication middleware for Express.
 * @param {JwtAuthOptions} [options]
 * @returns {import('express').RequestHandler}
 */
function jwtAuth(options = {}) {
  const {
    secret,
    algorithms = ['HS256'],
    passthrough = false,
    cookie = false,
    cookieAuth = false,
    cookieName = 'authorization',
    extractTokenFromAuthHeader = true,
    extractTokenFromQuery = false,
    ignoreExpiration = false,
    maxAge,
    issuer,
    audience,
    subject,
    isRevoked,
    allowedOrigins,
    allowInvalidOrigin = false,
    checkOriginOnly = false,
    cache = false,
    clockTolerance = 5,
    getToken,
    requestProperty = 'user',
  } = options;

  if (!secret && !allowedOrigins) {
    throw new Error('JWT secret or allowedOrigins must be provided.');
  }

  const jwtOptions = {
    algorithms: Array.isArray(algorithms) ? algorithms : [algorithms],
    ignoreExpiration: Boolean(ignoreExpiration),
  };

  if (clockTolerance != null) jwtOptions.clockTolerance = Number(clockTolerance);

  if (issuer != null) jwtOptions.issuer = issuer;
  if (audience != null) jwtOptions.audience = audience;
  if (subject != null) jwtOptions.subject = subject;

  if (maxAge != null) {
    jwtOptions.maxAge = Number(maxAge);
  }

  const allowOriginsSet = allowedOrigins ? new Set(Array.isArray(allowedOrigins) ? allowedOrigins : [allowedOrigins]) : null;

  const cacheMap = cache && typeof secret === 'function' ? new Map() : null;

  function sendForbidden(reason) {
    return next(createError(403, `Origin not allowed: ${reason}`, { code: 'ORIGIN_FORBIDDEN' }));
  }

  function sendUnauthorized(reason) {
    return next(createError(401, reason || 'Unauthorized', { code: 'JWT_INVALID' }));
  }

  function next(err) {
    return Promise.resolve().then(() => {
      if (typeof err === 'undefined' || err === null) return undefined;
      throw err;
    }).catch((e) => {
      (options && options.requestProperty ? options : {}) // no-op to avoid linter
      ;
      // Dispatch to Express error handler by calling next with the error
      return undefined;
    });
  }

  function extractAuthorizationBearer(req) {
    const auth = req.headers && req.headers.authorization;
    if (!auth || typeof auth !== 'string') return null;
    const parts = auth.split(/\s+/);
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') return parts[1];
    return null;
  }

  function extractJWTFromCookies(req, authCookie) {
    if (authCookie) {
      const val = req.cookies && req.cookies[authCookie];
      if (typeof val === 'string') return val;
    } else {
      const cookies = req.cookies || {};
      for (const k of Object.keys(cookies)) {
        const v = cookies[k];
        if (typeof v === 'string' && /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+$/.test(v)) {
          return v;
        }
      }
    }
    return null;
  }

  function extractJWTFromQuery(req) {
    const q = req.query || {};
    if (typeof q.token === 'string' && q.token.length > 0) return q.token;
    return null;
  }

  async function resolveSecret(header, req) {
    if (cacheMap) {
      const kid = header && header.kid;
      if (kid && cacheMap.has(kid)) return cacheMap.get(kid);
    }
    const resolved = typeof secret === 'function'
      ? await Promise.resolve(secret(header, req))
      : secret;

    if (cacheMap && header && header.kid && resolved != null) {
      cacheMap.set(header.kid, resolved);
    }
    return resolved;
  }

  return async function auth(req, res, next) {
    try {
      const hasOriginHeader = typeof req.headers.origin === 'string' && req.headers.origin.length > 0;

      if (allowOriginsSet) {
        if (!hasOriginHeader) {
          if (allowInvalidOrigin) {
            if (checkOriginOnly) return next();
          } else {
            return sendForbidden('missing origin');
          }
        } else if (!allowOriginsSet.has(req.headers.origin)) {
          return sendForbidden(req.headers.origin);
        } else if (checkOriginOnly) {
          return next();
        }
      }

      let token;
      if (typeof getToken === 'function') {
        token = getToken(req, 'auth');
      } else {
        if (extractTokenFromAuthHeader) {
          token = extractAuthorizationBearer(req);
        }
        if (!token && cookie) {
          token = extractJWTFromCookies(req, cookieAuth ? cookieName : null);
        }
        if (!token && extractTokenFromQuery) {
          token = extractJWTFromQuery(req);
        }
      }

      if (!token) {
        if (passthrough) {
          req[requestProperty] = undefined;
          return next();
        }
        return sendUnauthorized('No authorization token was found');
      }

      const decodedHeader = jwt.decode(token, { complete: true });
      if (!decodedHeader || !decodedHeader.header || !decodedHeader.header.alg) {
        if (passthrough) {
          req[requestProperty] = undefined;
          return next();
        }
        return sendUnauthorized('Invalid token format');
      }

      const header = decodedHeader.header;

      const resolvedSecret = await resolveSecret(header, req);
      if (!resolvedSecret) {
        return next(createError(500, 'Unable to get key for token verification', { code: 'JWT_KEY_RESOLUTION' }));
      }

      let payload;
      try {
        payload = jwt.verify(token, resolvedSecret, jwtOptions);
      } catch (err) {
        if (passthrough) {
          req[requestProperty] = undefined;
          if (err && (err.name === 'TokenExpiredError' || err.name === 'JsonWebTokenError')) {
            return next(); // silently passthrough on invalid/expired if requested
          }
          return next(err);
        }
        if (err && err.name === 'TokenExpiredError') {
          return sendUnauthorized('Token expired');
        }
        if (err && (err.name === 'JsonWebTokenError' || err.name === 'NotBeforeError')) {
          return sendUnauthorized('Invalid token');
        }
        return next(err);
      }

      if (typeof isRevoked === 'function') {
        const revoked = await Promise.resolve(isRevoked(payload, token));
        if (revoked === true) {
          if (passthrough) {
            req[requestProperty] = undefined;
            return next();
          }
          return sendUnauthorized('Token has been revoked');
        }
      }

      req[requestProperty] = payload;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * Convenience function to build an auth middleware reading the secret from environment variables.
 * @param {Object} [envOptions]
 * @param {string} [envOptions.secretEnvVar='JWT_SECRET']
 * @param {string} [envOptions.algorithmEnvVar='JWT_ALGORITHM']
 * @param {Object} [options] - Additional options passed to jwtAuth.
 * @returns {import('express').RequestHandler}
 */
function fromEnvironment(envOptions = {}, options = {}) {
  const { secretEnvVar = 'JWT_SECRET', algorithmEnvVar = 'JWT_ALGORITHM' } = envOptions;
  return jwtAuth({
    ...options,
    secret: process.env[secretEnvVar],
    algorithms: process.env[algorithmEnvVar] || options.algorithms || ['HS256'],
  });
}

module.exports = {
  jwtAuth,
  fromEnvironment,
};