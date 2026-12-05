// Run the Cradlewell demo in Expo Go: `npm run app`
// 1. Builds the demo into the Expo app (mobile/webapp.js) — no web server or browser involved.
// 2. Prints an Expo Go QR code in the terminal and saves it to qr/expo-go.png.
// 3. Starts Expo and keeps the app rebuilt on every save (scripts/watch-mobile.mjs). Same Wi-Fi by default; add `-- --tunnel` for a public tunnel where your network allows it.
import { spawn, spawnSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { mkdirSync, existsSync } from 'node:fs';
import QRCode from 'qrcode';

const tunnel = process.argv.includes('--tunnel');

function lanIp() {
  const all = Object.entries(networkInterfaces()).flatMap(([name, list]) => list.map((a) => ({ name, ...a })));
  const v4 = all.filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'));
  return (v4.find((a) => /wi-?fi|wlan/i.test(a.name)) ?? v4.find((a) => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address)) ?? v4[0])?.address;
}

// 1. Build the demo into the Expo app. On Wi-Fi it syncs with this PC's server (npm start + npm run db),
//    so bookings show in the admin dashboard; without the server it runs on its own demo data.
const apiIp = tunnel ? null : lanIp();
const buildEnv = { ...process.env, ...(apiIp && !process.env.CRADLEWELL_API ? { CRADLEWELL_API: `http://${apiIp}:5173` } : {}) };
const build = spawnSync(process.execPath, ['scripts/build-mobile.mjs'], { stdio: 'inherit', env: buildEnv });
if (build.status !== 0) process.exit(build.status ?? 1);

// 2. Install Expo app dependencies on first run
if (!existsSync('mobile/node_modules')) {
  console.log('Installing Expo app dependencies (first run only)…');
  const r = spawnSync('npm install', { cwd: 'mobile', stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const args = ['expo', 'start', tunnel ? '--tunnel' : '--lan', '--port', '8081'];
const env = { ...process.env };

if (!tunnel) {
  const ip = lanIp();
  if (!ip) { console.error('No Wi-Fi/LAN IP found. Connect this PC to Wi-Fi and try again.'); process.exit(1); }
  env.REACT_NATIVE_PACKAGER_HOSTNAME = ip;
  const url = `exp://${ip}:8081`;
  mkdirSync('qr', { recursive: true });
  await QRCode.toFile('qr/expo-go.png', url, { width: 600, margin: 2, color: { dark: '#252332', light: '#FFFFFF' } });
  console.log('\n================ Cradlewell in Expo Go ================');
  console.log(`Expo Go link: ${url}`);
  console.log('1. Install "Expo Go" on your phone (Play Store / App Store).');
  console.log('2. Connect the phone to the same Wi-Fi as this PC.');
  console.log('3. Android: open Expo Go > Scan QR code.  iPhone: scan with the Camera app.\n');
  console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
  console.log('Also saved as qr/expo-go.png. Press Ctrl+C to stop.');
  console.log('=======================================================\n');
} else {
  console.log('\nStarting Expo with a public tunnel. Scan the QR code Expo prints below with Expo Go.\n');
}

// 3. Start Expo (prints its own QR as well)
const child = spawn(`npx ${args.join(' ')}`, { cwd: 'mobile', stdio: 'inherit', shell: true, env });
// 4. Rebuild the app whenever the demo changes, so the phone shows every edit (Expo reloads it).
const watcher = spawn(process.execPath, ['scripts/watch-mobile.mjs'], { stdio: 'inherit', env: buildEnv });
const stop = () => { watcher.kill(); child.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
