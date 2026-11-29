import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initDb, wrapNodeSqlite } from '@/lib/db';

// Simulates an EXISTING live database (the original schema + real rows), then runs the new start-up migration on it.
test('migration adds new tables/columns to an existing database and keeps every existing row', async () => {
  const raw = new DatabaseSync(':memory:'); const db = wrapNodeSqlite(raw);
  const { SCHEMA } = await import('@/lib/schema'); const oldSchema = SCHEMA.slice(0, SCHEMA.indexOf('-- ===== Payments, refunds'));
  raw.exec(oldSchema);
  raw.exec("INSERT INTO dining_tables (id,label,seats) VALUES (1,'TABLE 01',2)");
  raw.exec("INSERT INTO users (name,email,phone,password_hash,role,verified,created_at) VALUES ('Old User','old@x.com','9000000001','h','customer',1,'2026-01-01')");
  raw.exec("INSERT INTO reservations (code,user_id,table_id,booking_date,start_min,end_min,guests,customer_name,customer_phone,status,payment_status,advance_paise,created_at,updated_at) SELECT 'VH-BK-OLD001',1,id,'2026-12-01',1140,1230,2,'Old User','9000000001','confirmed','paid',20000,'x','x' FROM (SELECT 1 AS id)");
  raw.exec("INSERT INTO payments (purpose,ref_id,user_id,provider,provider_order_id,provider_payment_id,amount_paise,status,created_at) VALUES ('booking',1,1,'razorpay','order_old','pay_old',20000,'paid','x')");
  assert.throws(() => raw.exec('SELECT method FROM payments'), /no such column/);
  await initDb(db); await initDb(db); // twice: must be harmless
  const n = async (t: string) => (await db.prepare(`SELECT COUNT(*) n FROM ${t}`).get()).n;
  assert.equal(await n('users'), 1); assert.equal(await n('reservations'), 1); assert.equal(await n('payments'), 1);
  assert.equal((await db.prepare('SELECT method FROM payments').get()).method, null);
  for (const t of ['refunds', 'webhook_events', 'email_log']) assert.equal(await n(t), 0);
  assert.equal((await db.prepare("SELECT code FROM reservations").get()).code, 'VH-BK-OLD001');
});
