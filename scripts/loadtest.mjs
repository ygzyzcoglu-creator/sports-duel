/**
 * HTTP load test for the main read paths, with many signed-in players.
 *   node scripts/loadtest.mjs [baseUrl] [players] [seconds] [connections]
 * Run it against a production build (npm run build; node server/dist/index.js) started with a
 * high RATE_LIMIT_PER_MINUTE, otherwise the per-account limit is what you measure.
 * It creates throw-away accounts named lt_<random>; use a disposable database.
 */
import autocannon from 'autocannon';

const [base = 'http://localhost:3101', players = '40', seconds = '10', conns = '50'] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);

async function register(i) {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `lt_${tag}_${i}`, email: `lt_${tag}_${i}@example.test`, password: 'load-test-pass-9', acceptTerms: true, ageConfirmed: true }),
  });
  if (!res.ok) throw new Error(`register ${res.status} ${await res.text()}`);
  return (await res.json()).token;
}

const tokens = [];
for (let i = 0; i < Number(players); i++) tokens.push(await register(i));
console.log(`${tokens.length} players registered\n`);

const routes = ['/api/profile', '/api/collection', '/api/rankings?sport=football', '/api/market?sport=football', '/api/packs', '/api/quests', '/api/cards'];
const rows = [];
for (const path of routes) {
  let n = 0;
  const r = await autocannon({
    url: base + path, connections: Number(conns), duration: Number(seconds),
    requests: [{ setupRequest: (req) => ({ ...req, headers: { ...req.headers, authorization: `Bearer ${tokens[n++ % tokens.length]}` } }) }],
  });
  rows.push({ path, 'req/s': Math.round(r.requests.average), 'p50 ms': r.latency.p50, 'p99 ms': r.latency.p99, non2xx: r.non2xx, errors: r.errors });
}
console.table(rows);
