// Keeps the Expo app up to date while you edit: rebuilds mobile/webapp.js whenever a file in src/ or assets/
// changes. Expo notices the new file and reloads the app on the phone by itself.
// Usage: npm run watch:mobile   (npm run app starts it too)
// Uses CRADLEWELL_API from the environment, like npm run build:mobile.
import { watch } from 'node:fs';
import { spawn } from 'node:child_process';

let timer = null;
let building = false;
let again = false;

function build() {
  if (building) { again = true; return; }
  building = true;
  const t0 = Date.now();
  const child = spawn(process.execPath, ['scripts/build-mobile.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
  child.stdout.on('data', () => {});
  child.on('exit', (code) => {
    building = false;
    const time = new Date().toLocaleTimeString();
    console.log(code === 0 ? `[${time}] Phone app updated (${Date.now() - t0} ms).` : `[${time}] Phone app build failed. Fix the error above and save again.`);
    if (again) { again = false; build(); }
  });
}

// Several files often change at once (an editor save, a script): wait a moment, then build once.
const changed = (file) => {
  if (file && !/\.(js|mjs|css|json|png|jpe?g|webp|woff2)$/i.test(file)) return;
  clearTimeout(timer);
  timer = setTimeout(build, 300);
};
for (const dir of ['src', 'assets']) watch(dir, { recursive: true }, (_, file) => changed(file));

build();
console.log('Watching src/ and assets/: the phone app rebuilds on every save. Press Ctrl+C to stop.');
