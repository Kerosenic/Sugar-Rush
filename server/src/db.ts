// Database: schema and sync cursor (see docs/01-prd.md)
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { seedTaxonomy } from './taxonomy.ts';
import { migrateTime } from './time/model.ts';
import { migrateFocus } from './focus/model.ts';
import { migrateGame } from './game/model.ts';
import { migrateFavorites } from './favorites.ts';
import { migrateOffline } from './offline.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS task (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  pos REAL NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','cancelled','delayed')),
  tier INTEGER CHECK (tier IS NULL OR tier >= 1),
  flag TEXT,
  note TEXT,
  source TEXT,
  source_ref TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  deleted_at TEXT,
  fa TEXT NOT NULL DEFAULT '{}',
  rev INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_rev ON task(rev);
CREATE INDEX IF NOT EXISTS idx_task_parent ON task(parent_id);
CREATE INDEX IF NOT EXISTS idx_task_completed ON task(completed_at);
CREATE TABLE IF NOT EXISTS task_tier (
  id INTEGER PRIMARY KEY CHECK (id >= 1),
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  pos REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS task_flag (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  pos REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS session (
  id_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT
);
`;

export function openDb(path: string): DatabaseSync {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const db = new DatabaseSync(path);
	db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
	db.exec(SCHEMA);
	db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('rev', 0)").run();
	tx(db, () => migrateTask(db));
	tx(db, () => migrateTime(db));
	tx(db, () => migrateFocus(db));
	tx(db, () => migrateGame(db));
	tx(db, () => migrateFavorites(db));
	tx(db, () => migrateOffline(db));
	return db;
}

/**
 * Task schema, applied stepwise:
 * - v1: tiers and flags become user-defined. The old task table pinned tier to 1~4 and flag to
 *   'important'/'star' through CHECK constraints, and SQLite cannot drop a CHECK in place, so the table is rebuilt once.
 * - v2: optional per-task `points` override for game mode.
 */
function migrateTask(db: DatabaseSync) {
	const row = db.prepare("SELECT value FROM meta WHERE key = 'task_schema'").get() as { value: number } | undefined;
	const v = row?.value ?? 0;
	if (v > 2) throw new Error('Cannot open a task database from a newer version');
	if (v < 1) migrateTaskV1(db);
	if (v < 2) {
		const cols = db.prepare('PRAGMA table_info(task)').all() as { name: string }[];
		if (!cols.some((c) => c.name === 'points')) db.exec('ALTER TABLE task ADD COLUMN points INTEGER CHECK (points IS NULL OR points BETWEEN 0 AND 100000)');
		db.prepare("INSERT INTO meta (key, value) VALUES ('task_schema', 2) ON CONFLICT(key) DO UPDATE SET value = 2").run();
	}
}

function migrateTaskV1(db: DatabaseSync) {
	const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task'").get() as { sql?: string } | undefined)?.sql ?? '';
	if (/BETWEEN 1 AND 4/.test(sql)) {
		db.exec('DROP INDEX IF EXISTS idx_task_rev; DROP INDEX IF EXISTS idx_task_parent; DROP INDEX IF EXISTS idx_task_completed;');
		db.exec('ALTER TABLE task RENAME TO task_legacy');
		db.exec(`CREATE TABLE task (
			id TEXT PRIMARY KEY,
			parent_id TEXT,
			pos REAL NOT NULL DEFAULT 0,
			title TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','cancelled','delayed')),
			tier INTEGER CHECK (tier IS NULL OR tier >= 1),
			flag TEXT,
			note TEXT,
			source TEXT,
			source_ref TEXT UNIQUE,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			completed_at TEXT,
			deleted_at TEXT,
			fa TEXT NOT NULL DEFAULT '{}',
			rev INTEGER NOT NULL
		)`);
		db.exec(`INSERT INTO task (id,parent_id,pos,title,status,tier,flag,note,source,source_ref,created_at,updated_at,completed_at,deleted_at,fa,rev)
			SELECT id,parent_id,pos,title,status,tier,flag,note,source,source_ref,created_at,updated_at,completed_at,deleted_at,fa,rev FROM task_legacy`);
		db.exec('DROP TABLE task_legacy');
		db.exec('CREATE INDEX idx_task_rev ON task(rev); CREATE INDEX idx_task_parent ON task(parent_id); CREATE INDEX idx_task_completed ON task(completed_at);');
	}

	seedTaxonomy(db);
	db.prepare("INSERT INTO meta (key, value) VALUES ('task_schema', 1) ON CONFLICT(key) DO UPDATE SET value = 1").run();
}

/** Monotonically increasing sync cursor: each task write takes a new value, clients use since=<rev> to pull the delta */
export function nextRev(db: DatabaseSync): number {
	db.prepare("UPDATE meta SET value = value + 1 WHERE key = 'rev'").run();
	return (db.prepare("SELECT value FROM meta WHERE key = 'rev'").get() as { value: number }).value;
}

export function currentRev(db: DatabaseSync): number {
	return (db.prepare("SELECT value FROM meta WHERE key = 'rev'").get() as { value: number }).value;
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
	db.exec('BEGIN');
	try {
		const r = fn();
		db.exec('COMMIT');
		return r;
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}
