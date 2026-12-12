// POST /api/review: the review form on galata.fi. Emails the review to the restaurant through
// Resend (Selora's verified selora.fi domain). Env: RESEND_API_KEY, REVIEW_TO, REVIEW_FROM.
// The visitor is shown the same thank-you whatever the stars (no review gating, see app.js).
const MAX = { name: 80, text: 3000 };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function field(body, name) {
  // FormData from the browser arrives as multipart/form-data
  const m = body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`));
  return m ? m[1] : '';
}

const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);

module.exports = async (req, res) => {
  const reply = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST') return reply(405, { error: 'method' });
  const origin = req.headers.origin || '';
  if (origin && !/^https:\/\/(www\.)?galata\.fi$|^https:\/\/galata-kebab-house[a-z0-9-]*\.vercel\.app$|^http:\/\/localhost(:\d+)?$/.test(origin)) return reply(403, { error: 'origin' });

  let raw;
  try { raw = (await readBody(req)).toString('utf8'); } catch { return reply(413, { error: 'size' }); }
  const ctype = req.headers['content-type'] || '';
  let get;
  if (ctype.includes('application/x-www-form-urlencoded')) { const p = new URLSearchParams(raw); get = (k) => p.get(k) || ''; }
  else get = (k) => field(raw, k);

  if (get('_gotcha')) return reply(200, { ok: true });            // bot filled the honeypot: pretend success
  const stars = Number(get('stars'));
  const name = clean(get('name'), MAX.name), text = clean(get('text'), MAX.text);
  if (!(stars >= 1 && stars <= 5) || !name || !text) return reply(400, { error: 'fields' });

  const key = process.env.RESEND_API_KEY, to = process.env.REVIEW_TO;
  if (!key || !to) return reply(500, { error: 'not configured' });
  const lang = (req.headers.referer || '').includes('/en') ? 'englanninkieliseltä sivulta' : 'suomenkieliseltä sivulta';
  const body = `Uusi arvio galata.fi:stä (${lang})\n\nArvosana: ${'★'.repeat(stars)}${'☆'.repeat(5 - stars)} (${stars}/5)\nNimi: ${name}\n\n${text}\n\n—\nLähetetty ${new Date().toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki' })}. Arvio ei julkaistu mihinkään; se tuli vain tähän sähköpostiin.`;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.REVIEW_FROM || 'Galata Kebab House <arviot@selora.fi>',
        to: to.split(',').map((s) => s.trim()).filter(Boolean),
        subject: `Uusi arvio ${stars}/5: ${name}`,
        text: body,
      }),
    });
    if (!r.ok) throw new Error(`resend ${r.status} ${(await r.text()).slice(0, 200)}`);
    return reply(200, { ok: true });
  } catch (e) {
    console.error('review mail failed', e.message);
    return reply(502, { error: 'send' });
  }
};
