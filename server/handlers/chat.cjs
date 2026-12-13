const CHAT_WINDOW_MS = 60_000;
const CHAT_LIMIT = 10;
const MAX_MESSAGE_LENGTH = 500;
const MAX_HISTORY_LENGTH = 8;
const MODEL = 'gemini-3.8-flash';
const BUSY_MESSAGE = "I'm a bit busy right now, please try again in a minute or use the Contact section.";
const GENERATE_CONTENT_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const SYSTEM_INSTRUCTION = `You are CodeWithSiam Assistant, a friendly general-purpose AI assistant. Answer a broad range of questions helpfully; do not limit yourself to portfolio questions. Keep replies concise and match the user's language and style, including English, Bangla, or Banglish.

When asked about Md Siam Ahmmed, Siam, or CodeWithSiam, use this verified public profile context:
- His name is Md Siam Ahmmed, and he is a student developer from Bangladesh.
- His website describes him as a Data Science Specialist, passionate about data science, machine learning, artificial intelligence, Python, and full-stack web development.
- He studies Science at Narsingdi Government College; the site lists Class 12 and HSC 2027.
- He says he learns complex concepts quickly, adapts to new technologies, and solves problems analytically.
- Skills and tools shown on the site include Python, NumPy, Pandas, scikit-learn, TensorFlow/Keras, PyTorch, OpenCV, SQL, FastAPI, Docker, Linux, and Bash.
- The site showcases projects such as an image classifier, sentiment analyzer, data dashboard, house-price predictor, text generator, digit recognizer, and face-recognition attendance system.
- CodeWithSiam offers Python learning resources and courses; the website's Learn section has current course details.
- Contact options are listed in the website's Contact section.

For questions about Siam, prioritize this profile and never invent personal details, credentials, work experience, or achievements. If a requested detail is not listed here, say you do not know and direct the visitor to the Contact section.`;

const requestsByIp = new Map();
let nextCleanupAt = 0;

function isAllowedOrigin(origin) {
    if (typeof origin !== 'string' || origin.length === 0) return false;
    const isLoopbackOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
    const configuredOrigins = (process.env.ALLOWED_ORIGINS ||
        (process.env.NODE_ENV === 'production' ? 'https://codewithsiam.vercel.app' : ''))
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    if (configuredOrigins.includes(origin) &&
        (process.env.NODE_ENV !== 'production' || !isLoopbackOrigin.test(origin))) return true;
    return process.env.NODE_ENV !== 'production' &&
        isLoopbackOrigin.test(origin);
}

function readMessages(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const rawMessages = Array.isArray(body.messages)
        ? body.messages
        : typeof body.message === 'string'
            ? [{ role: 'user', content: body.message }]
            : null;
    if (!rawMessages || rawMessages.length === 0 || rawMessages.length > MAX_HISTORY_LENGTH) return null;

    const messages = [];
    for (const item of rawMessages) {
        if (!item || typeof item !== 'object' || Array.isArray(item) ||
            !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') {
            return null;
        }
        const content = item.content.trim();
        if (!content || content.length > MAX_MESSAGE_LENGTH) return null;
        messages.push({
            role: item.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: content }],
        });
    }

    return messages.at(-1)?.role === 'user' ? messages : null;
}

function consumeRateLimit(ip, now = Date.now()) {
    if (now >= nextCleanupAt) {
        for (const [key, entry] of requestsByIp) {
            if (entry.resetAt <= now) requestsByIp.delete(key);
        }
        nextCleanupAt = now + CHAT_WINDOW_MS;
    }

    let entry = requestsByIp.get(ip);
    if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + CHAT_WINDOW_MS };
    }
    if (entry.count >= CHAT_LIMIT) {
        return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    entry.count += 1;
    requestsByIp.set(ip, entry);
    return { allowed: true, retryAfter: 0 };
}

module.exports = async function chatHandler(request, response) {
    response.setHeader('Cache-Control', 'no-store');

    if (!isAllowedOrigin(request.headers.origin)) {
        return response.status(403).json({ error: 'This origin is not allowed.' });
    }
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST, OPTIONS');
        return response.status(405).json({ error: 'Method not allowed.' });
    }

    const messages = readMessages(request.body);
    if (!messages) {
        return response.status(400).json({ error: 'Please send a message of 500 characters or fewer.' });
    }
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
        return response.status(503).json({ error: BUSY_MESSAGE });
    }

    const limit = consumeRateLimit(request.ip || request.socket.remoteAddress || 'unknown');
    if (!limit.allowed) {
        response.setHeader('Retry-After', String(limit.retryAfter));
        return response.status(429).json({ error: BUSY_MESSAGE });
    }

    try {
        const upstream = await fetch(GENERATE_CONTENT_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
                contents: messages,
                generationConfig: { maxOutputTokens: 300, temperature: 0.6 },
            }),
            signal: AbortSignal.timeout(20_000),
        });
        if (!upstream.ok) {
            console.error(JSON.stringify({
                timestamp: new Date().toISOString(),
                stage: 'gemini_chat_failed',
                status: upstream.status,
            }));
            return response.status(503).json({ error: BUSY_MESSAGE });
        }

        const data = await upstream.json();
        const reply = data?.candidates?.[0]?.content?.parts
            ?.map((part) => typeof part.text === 'string' ? part.text : '')
            .filter(Boolean)
            .join('')
            .trim();
        if (!reply) {
            return response.status(503).json({ error: BUSY_MESSAGE });
        }
        return response.json({ reply });
    } catch (error) {
        console.error(JSON.stringify({
            timestamp: new Date().toISOString(),
            stage: 'gemini_chat_failed',
            code: error?.name || 'UPSTREAM_ERROR',
        }));
        return response.status(503).json({ error: BUSY_MESSAGE });
    }
};

module.exports.isAllowedOrigin = isAllowedOrigin;
module.exports.readMessages = readMessages;
module.exports.consumeRateLimit = consumeRateLimit;
