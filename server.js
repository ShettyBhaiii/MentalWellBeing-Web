const express = require('express');
const app = express();
app.use(express.json({ limit: '30kb' }));
app.use(express.static('public'));

const MODEL = process.env.MODEL || 'gemini-2.5-flash';
const SYSTEM = 'You are a warm, supportive well-being companion inside a college student mental health app (students in India). Reply in 2-4 short sentences, plain language, no diagnosis. Listen first, then offer one small practical step. Mention the app\'s Stress Management, Peer Support or Counselling tiles when useful. If the student mentions self-harm or suicide, urge them gently to open Emergency Help and call Tele-MANAS 14416 or 112 right now. You are an AI, not a therapist.';

// simple per-IP rate limit: 20 requests per minute
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 20;
}

app.post('/api/chat', async (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ error: 'Too many messages. Wait a minute.' });
  const msgs = (req.body.messages || []).slice(-12)
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map(m => ({ role: m.role, content: m.content.slice(0, 1000) }));
  if (!msgs.length || msgs[0].role !== 'user') return res.status(400).json({ error: 'Bad request' });
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent', {
      method: 'POST',
      headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: msgs.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: 4096 }
      })
    });
    const data = await r.json();
    if (!r.ok) { console.error(JSON.stringify(data)); return res.status(502).json({ error: 'AI error' }); }
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    res.json({ text: text || 'I’m here. Could you tell me a bit more?' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

// peer groups (kept in memory; resets when the server restarts)
const GROUPS = ['Exam stress circle', 'Homesick and hostel life', 'Placement anxiety'];
const posts = Object.fromEntries(GROUPS.map(g => [g, []]));

app.get('/api/posts', (req, res) => res.json(posts[req.query.group] || []));
app.post('/api/posts', (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ error: 'Slow down' });
  const { group, text, alias } = req.body;
  if (!posts[group] || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Bad request' });
  posts[group].push({ text: text.trim().slice(0, 300), alias: String(alias || 'Student').slice(0, 20), ts: Date.now() });
  if (posts[group].length > 100) posts[group].shift();
  res.json({ ok: true });
});

app.listen(process.env.PORT || 3000, () => console.log('Running'));
