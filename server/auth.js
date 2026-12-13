const crypto = require('node:crypto');

const TOKEN_TTL_SECONDS = 12 * 60 * 60;

function safeEqual(left, right) {
    const leftBuffer = Buffer.from(String(left));
    const rightBuffer = Buffer.from(String(right));
    return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(pin, salt, 32).toString('hex');
    return { salt, hash };
}

function verifyPin(pin, credentials) {
    if (typeof pin !== 'string' || !/^(?:\d{4}|\d{6})$/.test(pin) || !credentials?.salt || !credentials?.hash) return false;
    const actual = crypto.scryptSync(pin, credentials.salt, 32).toString('hex');
    return safeEqual(actual, credentials.hash);
}

function createToken(payload, secret) {
    const body = Buffer.from(JSON.stringify({
        ...payload,
        exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS
    })).toString('base64url');
    const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return `${body}.${signature}`;
}

function verifyToken(token, secret) {
    if (typeof token !== 'string') return null;
    const [body, signature] = token.split('.');
    if (!body || !signature) return null;
    const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    if (!safeEqual(signature, expected)) return null;
    try {
        const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
        if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
        return payload;
    } catch {
        return null;
    }
}

function bearerToken(req) {
    const authorization = req.get('authorization') || '';
    return authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
}

function requireScope(scope, secret) {
    return (req, res, next) => {
        const identity = verifyToken(bearerToken(req), secret);
        if (!identity || identity.scope !== scope) {
            return res.status(401).json({ error: 'Du må logge inn.' });
        }
        req.identity = identity;
        next();
    };
}

module.exports = { createToken, hashPin, requireScope, safeEqual, verifyPin };