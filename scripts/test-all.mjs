// Runs every server and browser test in one go: the logic tests, then the dashboard, security, sign-in, group class
// and payment walkthroughs, each against a test server this script starts on port 5198 and stops again.
// Each walkthrough gets its own new, empty test database (<MYSQL_DATABASE>_1, _2, ...), deleted again afterwards, so
// no walkthrough sees another's bookings. The name must contain "test", so the live database is never touched:
//   MYSQL_DATABASE=cradlewell_test npm run test:all
// Razorpay, Cal.com, Hashboard and the nurse app's sign-in server are stand-ins the tests run themselves; nothing real is called.
import { spawn } from 'node:child_process';
import mysql from 'mysql2/promise';
import { config } from '../server/db.mjs';

const DB = process.env.MYSQL_DATABASE ?? '';
if (!/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const PORT = 5198;
const BASE = `http://localhost:${PORT}`;
const TEST_ENV = { PORT: String(PORT), CRADLEWELL_DEMO: '1', EXPO_PUSH_URL: 'http://localhost:5194/push', PINS_REQUIRED_FROM: '2026-12-01', CRADLEWELL_FIXED_CLOCK: '1', CRADLEWELL_MAIL_TEST: '1',
  CRADLEWELL_CAL_TEST_URL: 'http://localhost:5197/v2', CRADLEWELL_HASHBOARD_TEST_URL: 'http://localhost:5193/api/v1', NURSE_BACKEND_URL: 'http://localhost:5196' };
// The payment test needs Razorpay switched on (its stand-in); the others need it off (they pay without Razorpay).
const PAY_ENV = { RAZORPAY_KEY_ID: 'rzp_test_stub', RAZORPAY_KEY_SECRET: 'stub_secret', CRADLEWELL_RAZORPAY_TEST_URL: 'http://localhost:5195/v1' };
// Names after the command run only those walkthroughs, e.g. npm run test:all -- security-e2e
const only = process.argv.slice(2);
const RUNS = [['admin-e2e', {}], ['security-e2e', {}], ['auth-e2e', { REVIEW_MOBILE: '9000099999', REVIEW_CODE: '246810' }], ['class-cal-e2e', {}], ['hashboard-e2e', {}], ['pay-e2e', PAY_ENV]].filter(([t]) => !only.length || only.includes(t));
const dropDb = async (name) => {
  const c = await mysql.createConnection({ host: config.host, port: config.port, user: config.user, password: config.password });
  try { await c.query(`DROP DATABASE IF EXISTS \`${name}\``); } finally { await c.end(); }
};

// Runs a command; answers its exit code and everything it printed (also shown as it runs).
const run = (args, env = {}) => new Promise((done) => {
  const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; process.stdout.write(d); });
  p.on('close', (code) => done({ code, out }));
});

async function startServer(env) {
  const server = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, ...TEST_ENV, ...env }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return server;
  }
  server.kill();
  throw new Error(`The test server did not start on port ${PORT} (is something else using it?).`);
}

const summary = [];
const unit = await run(['--test', 'tests/']);
summary.push([unit.code === 0 ? 'PASS' : 'FAIL', 'npm test (logic tests)']);
for (const [i, [t, env]] of RUNS.entries()) {
  const name = `${DB}_${i + 1}`;
  await dropDb(name); // left over from a run that was stopped half-way
  const server = await startServer({ ...env, MYSQL_DATABASE: name });
  try {
    console.log(`\n===== ${t} (database ${name}) =====`);
    const r = await run([`scripts/${t}.mjs`], { ...env, BASE, MYSQL_DATABASE: name });
    // Each walkthrough ends with "<passed>/<all> passed"; a crash or a missing line counts as a failure.
    const m = /(\d+)\/(\d+) passed/.exec(r.out.split('\n').reverse().find((l) => /\d+\/\d+ passed/.test(l)) ?? '');
    const ok = r.code === 0 && m && m[1] === m[2];
    summary.push([ok ? 'PASS' : 'FAIL', `${t}${m ? ` (${m[1]}/${m[2]})` : ' (did not finish)'}`]);
  } finally {
    server.kill();
    await new Promise((r) => setTimeout(r, 500));
    await dropDb(name);
  }
}
console.log(`\n===== Summary =====\n${summary.map(([s, t]) => `${s}  ${t}`).join('\n')}`);
process.exit(summary.every(([s]) => s === 'PASS') ? 0 : 1);
