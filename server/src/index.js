import './env.js';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';

const require = createRequire(import.meta.url);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const isDirectExecution = process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const communityApiHandlers = new Map([
    ['/api/chat', require('../handlers/chat.cjs')],
    ['/api/create-community-post', require('../handlers/create-community-post.cjs')],
    ['/api/create-community-comment', require('../handlers/create-community-comment.cjs')],
    ['/api/delete-community-comment', require('../handlers/delete-community-comment.cjs')],
    ['/api/sign-upload', require('../handlers/sign-upload.cjs')],
    ['/api/verify-media', require('../handlers/verify-media.cjs')],
    ['/api/delete-media', require('../handlers/delete-media.cjs')],
    ['/api/delete-community-post', require('../handlers/delete-community-post.cjs')],
    ['/api/report-community-content', require('../handlers/report-community-content.cjs')],
    ['/api/list-community-reports', require('../handlers/list-community-reports.cjs')],
    ['/api/resolve-community-report', require('../handlers/resolve-community-report.cjs')],
    ['/api/create-comment', require('../handlers/create-comment.cjs')],
    ['/api/toggle-comment-reaction', require('../handlers/toggle-comment-reaction.cjs')],
    ['/api/toggle-reaction', require('../handlers/toggle-reaction.cjs')],
    ['/api/toggle-community-reaction', require('../handlers/toggle-community-reaction.cjs')],
    ['/api/delete-comment', require('../handlers/delete-comment.cjs')],
    ['/api/toggle-follow', require('../handlers/toggle-follow.cjs')],
    ['/api/delete-post', require('../handlers/delete-post.cjs')],
    ['/api/delete-account', require('../handlers/delete-account.cjs')],
    ['/api/create-notification', require('../handlers/create-notification.cjs')],
    ['/api/admin-delete-post', require('../handlers/admin-delete-post.cjs')],
]);
const app = express();
const port = Number(process.env.PORT) || 8000;
const PRODUCTION_ORIGIN = 'https://codewithsiam.vercel.app';

export function getAllowedOrigins(nodeEnv = process.env.NODE_ENV, configured = process.env.ALLOWED_ORIGINS) {
    const defaults = nodeEnv === 'production'
        ? PRODUCTION_ORIGIN
        : `${PRODUCTION_ORIGIN},http://localhost:5173`;
    const configuredOrigins = (configured || defaults)
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    const localOrigins = nodeEnv === 'production'
        ? []
        : ['http://localhost:5173', 'http://127.0.0.1:5173'];
    const isLoopbackOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

    return new Set([...configuredOrigins, ...localOrigins]
        .filter((origin) => nodeEnv !== 'production' || !isLoopbackOrigin.test(origin)));
}

const allowedOrigins = getAllowedOrigins();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet(isDirectExecution ? { contentSecurityPolicy: false } : undefined));
app.use(cors({
    origin(origin, callback) {
        const isLocalDevelopmentOrigin = process.env.NODE_ENV !== 'production' &&
            /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin || '');
        if (!origin || allowedOrigins.has(origin) || isLocalDevelopmentOrigin) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS.'));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Firebase-AppCheck']
}));
app.use(express.json({ limit: '16kb' }));
app.use((req, _res, next) => {
    req.requestId = randomUUID();
    next();
});

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
app.use((req, res, next) => {
    const handler = communityApiHandlers.get(req.path);
    if (!handler) return next();
    return Promise.resolve(handler(req, res)).catch(next);
});

app.use((error, _req, res, _next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (error instanceof SyntaxError && 'body' in error) return res.status(400).json({ error: 'Invalid JSON request.' });
    if (error?.message === 'Origin not allowed by CORS.') return res.status(403).json({ error: 'This origin is not allowed.' });
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), stage: 'request_failed', code: error?.code || 'REQUEST_ERROR' }));
    return res.status(500).json({ error: 'The request could not be completed.' });
});

if (isDirectExecution) {
    app.use((req, res, next) => {
        if (/^\/(?:server|node_modules|tests|\.git|\.vscode)(?:\/|$)/.test(req.path)) {
            return res.sendStatus(404);
        }
        next();
    });
    app.use(express.static(projectRoot, { dotfiles: 'deny' }));
    app.listen(port, () => {
        console.info(JSON.stringify({ timestamp: new Date().toISOString(), stage: 'server_listening', port }));
    });
}

export default app;