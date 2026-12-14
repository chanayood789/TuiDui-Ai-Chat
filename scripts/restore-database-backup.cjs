#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { Pool } = require("pg");

const tables = [
  "users",
  "messages",
  "memories",
  "reminders",
  "assets",
  "pending_images",
  "reminder_deliveries",
  "processed_events",
  "ops_events",
];

async function main() {
  const file = process.argv[2];
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || process.env.POSTGRES_URL_NON_POOLING;
  const passphrase = process.env.BACKUP_ENCRYPTION_KEY;
  if (!file || !databaseUrl || !passphrase) {
    throw new Error("Usage: DATABASE_URL=... BACKUP_ENCRYPTION_KEY=... CONFIRM_DATABASE_RESTORE=YES node scripts/restore-database-backup.cjs <backup.tdb.enc>");
  }
  if (process.env.CONFIRM_DATABASE_RESTORE !== "YES") {
    throw new Error("Restore refused. Set CONFIRM_DATABASE_RESTORE=YES after confirming the target database; all existing application tables will be replaced.");
  }

  const encrypted = fs.readFileSync(file);
  if (encrypted.length < 50 || encrypted.subarray(0, 6).toString() !== "TDBK01") throw new Error("Unrecognized backup file");
  const salt = encrypted.subarray(6, 22);
  const iv = encrypted.subarray(22, 34);
  const tag = encrypted.subarray(34, 50);
  const ciphertext = encrypted.subarray(50);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const snapshot = JSON.parse(zlib.gunzipSync(compressed).toString("utf8"));
  if (snapshot.format !== "tuidui-postgres-json-v1" || !snapshot.tables) throw new Error("Backup format is not supported");

  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10000 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("TRUNCATE TABLE " + tables.join(", ") + " RESTART IDENTITY CASCADE");
    for (const table of tables) {
      const rows = snapshot.tables[table] || [];
      for (const row of rows) {
        const columns = Object.keys(row);
        if (!columns.length || columns.some((column) => !/^[a-z_][a-z0-9_]*$/.test(column))) {
          throw new Error("Backup contains an invalid column name");
        }
        const values = columns.map((column) => row[column]);
        const placeholders = values.map((_, index) => "$" + (index + 1)).join(", ");
        await client.query(
          "INSERT INTO " + table + " (" + columns.join(", ") + ") VALUES (" + placeholders + ")",
          values,
        );
      }
    }
    await client.query("SELECT setval(pg_get_serial_sequence('ops_events', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM ops_events), 1), 1), true)");
    await client.query("COMMIT");
    process.stdout.write("Database restored from " + snapshot.createdAt + " (Bangkok backup date " + snapshot.dateKey + ").\n");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
});
