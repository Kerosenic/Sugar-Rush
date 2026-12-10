import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { applyChange, getTask } from '../src/tasks.ts';
import { createFlag, createTier, listTiers, listTaxonomy, removeFlag, removeTier, updateFlag, updateTier } from '../src/taxonomy.ts';

const T = (s: number) => new Date(Date.UTC(2026, 11, 3, 0, 0, s)).toISOString();

describe('tiers and flags', () => {
	it('seeds the shipped defaults on a fresh database', () => {
		const db = openDb(':memory:');
		const { tiers, flags } = listTaxonomy(db);
		expect(tiers.map((t) => t.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(tiers.map((t) => t.name)).toEqual(['BREAK', 'ACADEMICS/WORK', 'CONNECTION', 'CREATION', 'SELF-CARE', 'EXERCISE', 'OTHER', 'LEARNING']);
		expect(flags.map((f) => f.id)).toEqual(['important', 'star']);
	});

	it('renames and recolors in place, so tasks keep their tier', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A', tier: 2, flag: 'star' } });
		updateTier(db, '2', { name: 'This week', color: '#123456' });
		updateFlag(db, 'star', { name: 'Favourite', color: '#654321' });
		expect(getTask(db, 'a1')!.tier).toBe(2);
		expect(getTask(db, 'a1')!.flag).toBe('star');
		expect(listTiers(db)[1]).toMatchObject({ id: 2, name: 'This week', color: '#123456' });
		expect(listTaxonomy(db).flags[1]).toMatchObject({ id: 'star', name: 'Favourite', color: '#654321' });
	});

	it('adds tiers beyond the defaults, appended after the existing ones', () => {
		const db = openDb(':memory:');
		const { tiers } = createTier(db, { name: 'Someday', color: '#abcdef' });
		expect(tiers.at(-1)).toMatchObject({ id: 9, name: 'Someday', color: '#abcdef' });
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A', tier: 9 } });
		expect(getTask(db, 'a1')!.tier).toBe(9);
	});

	it('refuses to delete a tier or flag that live tasks still use', () => {
		const db = openDb(':memory:');
		applyChange(db, { id: 'a1', updated_at: T(1), fields: { title: 'A', tier: 1, flag: 'important' } });
		expect(() => removeTier(db, '1')).toThrowError(/Tasks still use this tier/);
		expect(() => removeFlag(db, 'important')).toThrowError(/Tasks still use this flag/);
		// Once no live task points at them they can go, and the task keeps its (now unknown) values untouched
		applyChange(db, { id: 'a1', updated_at: T(2), fields: { tier: null, flag: null } });
		expect(removeTier(db, '1').tiers.map((t) => t.id)).toEqual([2, 3, 4, 5, 6, 7, 8]);
		expect(removeFlag(db, 'important').flags.map((f) => f.id)).toEqual(['star']);
	});

	it('gives a custom flag a readable, unique id', () => {
		const db = openDb(':memory:');
		const first = createFlag(db, { name: 'Blocked', color: '#ff0000' }).flags.at(-1)!;
		const second = createFlag(db, { name: 'Blocked', color: '#00ff00' }).flags.at(-1)!;
		expect(first.id).toBe('blocked');
		expect(second.id).not.toBe(first.id);
		expect(second.name).toBe('Blocked');
	});

	it('rejects an empty name and a bad color', () => {
		const db = openDb(':memory:');
		expect(() => createTier(db, { name: '  ', color: '#abcdef' })).toThrow();
		expect(() => createTier(db, { name: 'Ok', color: 'red' })).toThrow();
	});
});

describe('task schema migration', () => {
	const dir = mkdtempSync(join(tmpdir(), 'candy-migrate-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it('rebuilds the old 1~4 tier / important-star flag table and keeps every row', () => {
		const path = join(dir, 'legacy.db');
		const old = new DatabaseSync(path);
		old.exec(`CREATE TABLE task (
			id TEXT PRIMARY KEY, parent_id TEXT, pos REAL NOT NULL DEFAULT 0, title TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','cancelled','delayed')),
			tier INTEGER CHECK (tier IS NULL OR tier BETWEEN 1 AND 4),
			flag TEXT CHECK (flag IS NULL OR flag IN ('important','star')),
			note TEXT, source TEXT, source_ref TEXT UNIQUE,
			created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, deleted_at TEXT,
			fa TEXT NOT NULL DEFAULT '{}', rev INTEGER NOT NULL
		);
		CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
		INSERT INTO meta (key, value) VALUES ('rev', 7);`);
		old.prepare('INSERT INTO task (id,title,tier,flag,created_at,updated_at,rev) VALUES (?,?,?,?,?,?,?)').run('a1', 'Old task', 3, 'star', T(1), T(1), 7);
		old.close();

		const db = openDb(path);
		expect(getTask(db, 'a1')).toMatchObject({ title: 'Old task', tier: 3, flag: 'star', rev: 7 });
		// The widened checks now accept a fifth tier and a custom flag
		applyChange(db, { id: 'a2', updated_at: T(2), fields: { title: 'New', tier: 5, flag: 'blocked' } });
		expect(getTask(db, 'a2')).toMatchObject({ tier: 5, flag: 'blocked' });
		// Migration runs once and is idempotent
		db.close();
		const again = openDb(path);
		expect(getTask(again, 'a1')).toMatchObject({ title: 'Old task', tier: 3 });
		again.close();
	});
});
