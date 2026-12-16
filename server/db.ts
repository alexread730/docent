import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(config.dataDir, 'docent.db'));
db.exec(`
  PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS usage (at INTEGER NOT NULL, pr TEXT, kind TEXT NOT NULL, model TEXT, fresh INTEGER NOT NULL, cached INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS usage_at ON usage (at);
`);

const getQ = db.prepare('SELECT v FROM kv WHERE k = ?');
const setQ = db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v');
const delQ = db.prepare('DELETE FROM kv WHERE k = ?');
const scanQ = db.prepare('SELECT k, v FROM kv WHERE k >= ? AND k < ?');
const useQ = db.prepare('INSERT INTO usage VALUES (?, ?, ?, ?, ?, ?)');
const dayQ = db.prepare('SELECT kind, SUM(fresh) AS fresh, SUM(cached) AS cached FROM usage WHERE at >= ? GROUP BY kind');

/** Reads a saved JSON value. */
export function load<T>(key: string): T | null {
  const r = getQ.get(key) as { v: string } | undefined;
  return r ? (JSON.parse(r.v) as T) : null;
}
/** Saves a JSON value. */
export const save = (key: string, value: unknown): void => void setQ.run(key, JSON.stringify(value));
/** Deletes a saved value. */
export const drop = (key: string): void => void delQ.run(key);
/** Reads every saved value whose key starts with the prefix. */
export const scan = <T>(prefix: string): { key: string; value: T }[] =>
  (scanQ.all(prefix, prefix + '￿') as { k: string; v: string }[]).map((r) => ({ key: r.k, value: JSON.parse(r.v) as T }));

/** Records tokens. "fresh" is what counts most against a plan; "cached" is re-read context. */
export const recordUsage = (pr: string, kind: string, model: string, fresh: number, cached: number): void =>
  void useQ.run(Date.now(), pr, kind, model, fresh, cached);

/** Today's tokens by kind, the typical size of each review, and the daily limit. */
export function usage() {
  const start = new Date().setHours(0, 0, 0, 0);
  const kinds: Record<string, number> = { tour: 0, explain: 0, review: 0 };
  let cached = 0;
  for (const r of dayQ.all(start) as { kind: string; fresh: number; cached: number }[]) {
    kinds[r.kind.split(':')[0]!]! += r.fresh;
    cached += r.cached;
  }
  const typical = load<Record<string, number>>('typical') ?? {};
  return { kinds, cached, today: Object.values(kinds).reduce((a, b) => a + b, 0), typical, limit: load<number>('limit') };
}

/** Remembers the size of a finished review. Recent ones count more. */
export function recordTypical(skill: string, tokens: number): void {
  const t = load<Record<string, number>>('typical') ?? {};
  save('typical', { ...t, [skill]: Math.round(t[skill] ? t[skill] * 0.6 + tokens * 0.4 : tokens) });
}
