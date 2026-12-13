const express = require('express');
const path = require('node:path');
const api = require('./server/api');

const app = express();
const allowedOrigins = new Set((process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean));

app.use((req, res, next) => {
    const origin = req.get('origin');
    if (!origin || allowedOrigins.has(origin) || (!process.env.CORS_ORIGINS && /^https?:\/\/localhost(?::\d+)?$/.test(origin))) {
        if (origin) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Vary', 'Origin');
            res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        }
        if (req.method === 'OPTIONS') return res.sendStatus(204);
        return next();
    }
    res.status(403).json({ error: 'Nettstedet har ikke tilgang.' });
});

app.use(express.json({ limit: '3mb' }));
app.use('/api', api);
app.use(express.static(path.join(__dirname, 'public')));

if (require.main === module) {
    const port = process.env.PORT || 8080;
    app.listen(port, () => {
        console.log(`Sjakkturnering running on http://localhost:${port}`);
        if (!process.env.ADMIN_CODE) console.warn('WARNING: ADMIN_CODE is not set; using the development default "admin".');
        if (!process.env.SESSION_SECRET) console.warn('WARNING: SESSION_SECRET is not set; sessions reset when the server restarts.');
        if (!process.env.AZURE_STORAGE_CONNECTION_STRING) console.warn('Using local file storage in .data/.');
    });
}

module.exports = app;