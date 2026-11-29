// Applies the schema + safe migrations to the database named in .env.local (Turso or the local file). Never deletes data.
// Run:  npm run migrate
import { getDb } from '../lib/db';
(async () => {
  const db = await getDb();           // getDb() already runs initDb() = schema + migrate()
  const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();
  console.log('Database is up to date. Tables:', tables.map((t: any) => t.name).join(', '));
  process.exit(0);
})().catch((e) => { console.error('Migration failed:', e.message); process.exit(1); });
