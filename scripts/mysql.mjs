// Runs a private local MySQL server for development (Windows, MySQL Server 8.4 installed).
// Data lives in %LOCALAPPDATA%\Cradlewell\mysql-data (outside OneDrive, never in the repo).
// Listens on 127.0.0.1:3307 only (3306 is left free for any other MySQL on this PC). Usage: npm run db   (Ctrl+C to stop)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const base = process.env.MYSQL_BASEDIR
  || ['8.4', '9.0', '8.0'].map((v) => `C:\\Program Files\\MySQL\\MySQL Server ${v}`).find((p) => existsSync(join(p, 'bin', 'mysqld.exe')));
if (!base) { console.error('MySQL Server not found. Install it, or set MYSQL_BASEDIR.'); process.exit(1); }

const data = process.env.MYSQL_DATADIR || join(process.env.LOCALAPPDATA || '.', 'Cradlewell', 'mysql-data');
const port = process.env.MYSQL_PORT || '3307';
const mysqld = join(base, 'bin', 'mysqld.exe');

if (!existsSync(data) || readdirSync(data).length === 0) {
  mkdirSync(data, { recursive: true });
  console.log(`Creating MySQL data folder: ${data}`);
  const r = spawnSync(mysqld, ['--initialize-insecure', `--basedir=${base}`, `--datadir=${data}`], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

console.log(`MySQL on 127.0.0.1:${port} (data: ${data}). Ctrl+C to stop.`);
const child = spawn(mysqld, [`--basedir=${base}`, `--datadir=${data}`, `--port=${port}`, '--bind-address=127.0.0.1', '--mysqlx=OFF', '--console'], { stdio: 'inherit' });
const stop = () => { spawnSync(join(base, 'bin', 'mysqladmin.exe'), ['-uroot', `--port=${port}`, 'shutdown'], { stdio: 'ignore' }); child.kill(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
