// Usage: node add-admin.js <usuario> <contraseña>  — creates or resets an admin (owner or manager).
import { openDb } from './db.js';
import { seedAdmin } from './server.js';
try { process.loadEnvFile(); } catch {}
const [user, pass] = process.argv.slice(2);
await seedAdmin(await openDb(), user, pass);
console.log(`Administrador ${user} listo.`);
