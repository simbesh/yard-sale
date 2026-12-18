import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

export function openDatabase(filename: string) {
  const sqlite = new Database(filename, { create: true });
  sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: "migrations" });
  return db;
}
