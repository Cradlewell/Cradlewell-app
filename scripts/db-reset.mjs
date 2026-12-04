// Deletes the Cradlewell database so the server re-creates it with the demo data.
// Usage: npm run db:reset   (then restart `npm start`)
import mysql from 'mysql2/promise';
import { config } from '../server/db.mjs';

const conn = await mysql.createConnection({ host: config.host, port: config.port, user: config.user, password: config.password });
await conn.query(`DROP DATABASE IF EXISTS \`${config.database}\``);
await conn.end();
console.log(`Deleted database "${config.database}". Restart the server (npm start) to load the demo data again.`);
