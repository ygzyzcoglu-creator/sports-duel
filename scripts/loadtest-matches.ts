/**
 * Gameplay load test: many players play complete bot matches at the same time through the API
 * (create → one action per turn → finished). Every action is a locked transaction plus an engine
 * step plus a write, so this is the hottest write path of the game.
 *   npx tsx scripts/loadtest-matches.ts [baseUrl] [players] [matchesPerPlayer]
 * Use a disposable database: it creates accounts named lm_<random>.
 */
import { attackPlans, defensePlans, type MatchView } from '@sports-duel/shared';

const [base = 'http://localhost:3101', players = '50', perPlayer = '2'] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const latencies: number[] = [];
let errors = 0;

async function call(path: string, token: string | null, body?: unknown) {
  const t0 = performance.now();
  const res = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ms = performance.now() - t0;
  if (!res.ok) { errors++; throw new Error(`${path} ${res.status} ${await res.text()}`); }
  return { json: await res.json() as any, ms };
}

function move(v: MatchView) {
  const mine = v.sides[v.me].players.filter((p) => p.slot !== 'GK');
  if (v.possession === v.me) return { plan: attackPlans(v.sport)[1]!.id, keyPlayer: mine[mine.length - 1]!.uid, cards: [] };
  return { plan: defensePlans(v.sport)[0]!.id, cards: [] };
}

async function playerLoop(i: number) {
  const { json } = await call('/api/auth/register', null, {
    username: `lm_${tag}_${i}`, email: `lm_${tag}_${i}@example.test`, password: 'load-test-pass-9', acceptTerms: true, ageConfirmed: true });
  const token = json.token as string;
  for (let n = 0; n < Number(perPlayer); n++) {
    let { json: { match } } = await call('/api/matches', token, { sport: n % 2 ? 'basketball' : 'football', level: 'normal' });
    while (match.view.status === 'active') {
      const r = await call(`/api/matches/${match.id}/action`, token, { turn: match.view.turn, action: move(match.view) });
      latencies.push(r.ms);
      match = r.json.match;
    }
  }
}

const t0 = performance.now();
const results = await Promise.allSettled(Array.from({ length: Number(players) }, (_, i) => playerLoop(i)));
const secs = (performance.now() - t0) / 1000;
const failed = results.filter((r) => r.status === 'rejected');
latencies.sort((a, b) => a - b);
const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]?.toFixed(1);
console.log(`${players} concurrent players × ${perPlayer} matches in ${secs.toFixed(1)}s`);
console.log(`actions: ${latencies.length} (${(latencies.length / secs).toFixed(0)}/s)  p50 ${pct(0.5)} ms  p95 ${pct(0.95)} ms  p99 ${pct(0.99)} ms`);
console.log(`failed players: ${failed.length}, http errors: ${errors}`);
if (failed[0]) console.log((failed[0] as PromiseRejectedResult).reason);
