// api/coach.js
// Backend proxy for Essay Quest. Runs as a Vercel serverless function.
// Keeps the real Anthropic API key on the server — it must NEVER be sent to the browser.
//
// Set the environment variable ANTHROPIC_API_KEY in your Vercel project settings
// (Project → Settings → Environment Variables) before deploying.

// --- very basic in-memory rate limiting -------------------------------------------
// Note: serverless functions don't share memory across cold starts/regions, so this
// is a soft speed bump, not a hard guarantee. For real production traffic, swap this
// for a shared store (e.g. Upstash Redis) — ask if you want that upgrade.
const requestLog = new Map(); // ip -> array of timestamps (ms)
const WINDOW_MS = 60 * 1000;   // 1 minute window
const MAX_REQUESTS_PER_WINDOW = 20; // generous for one student's active session

function isRateLimited(ip) {
  const now = Date.now();
  const timestamps = (requestLog.get(ip) || []).filter(t => now - t < WINDOW_MS);
  timestamps.push(now);
  requestLog.set(ip, timestamps);
  return timestamps.length > MAX_REQUESTS_PER_WINDOW;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: { message: 'Method not allowed' } });
    return;
  }

  const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  if (isRateLimited(ip)) {
    res.status(429).json({ error: { message: 'Too many requests — slow down a moment.' } });
    return;
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    res.status(500).json({ error: { message: 'Server is missing ANTHROPIC_API_KEY. Set it in your hosting provider\'s environment variables.' } });
    return;
  }

  const { system, messages } = req.body || {};
  if (!messages || !Array.isArray(messages)) {
    res.status(400).json({ error: { message: 'Request must include a "messages" array.' } });
    return;
  }

  try {
    const anthropicRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 1000,
        system: system || undefined,
        messages
      })
    });

    const data = await anthropicRes.json();
    res.status(anthropicRes.status).json(data);
  } catch (err) {
    res.status(500).json({ error: { message: 'Could not reach the AI service: ' + err.message } });
  }
};
