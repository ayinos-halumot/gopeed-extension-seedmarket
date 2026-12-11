import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const dataDir = process.env.SEEDMARKET_DATA || path.join(here, '..', 'data')
fs.mkdirSync(dataDir, { recursive: true })

export const db = new DatabaseSync(path.join(dataDir, 'seedmarket.db'))
db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA synchronous = NORMAL')

db.exec(`
CREATE TABLE IF NOT EXISTS torrents (
  infohash   TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  size       INTEGER NOT NULL DEFAULT 0,
  files      INTEGER NOT NULL DEFAULT 0,
  seeders    INTEGER NOT NULL DEFAULT 0,
  leechers   INTEGER NOT NULL DEFAULT 0,
  category   TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL DEFAULT '',
  magnet     TEXT NOT NULL DEFAULT '',
  detail     TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_torrents_updated ON torrents(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_torrents_name    ON torrents(name);

CREATE TABLE IF NOT EXISTS torrent_tags (
  infohash TEXT NOT NULL,
  tag      TEXT NOT NULL,
  PRIMARY KEY (infohash, tag)
);
CREATE INDEX IF NOT EXISTS idx_tags_tag ON torrent_tags(tag);

CREATE TABLE IF NOT EXISTS archive (
  infohash TEXT PRIMARY KEY,
  note     TEXT NOT NULL DEFAULT '',
  saved_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shares (
  infohash TEXT PRIMARY KEY,
  path     TEXT NOT NULL DEFAULT '',
  shared   INTEGER NOT NULL DEFAULT 1,
  added_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS feeds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  url        TEXT NOT NULL UNIQUE,
  title      TEXT NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  last_fetch INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS trackers (
  url        TEXT PRIMARY KEY,
  enabled    INTEGER NOT NULL DEFAULT 1,
  last_ok    INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
`)

const now = () => Date.now()

export function kvGet(key, fallback = '') {
  const row = db.prepare('SELECT v FROM kv WHERE k = ?').get(key)
  return row ? row.v : fallback
}

export function kvSet(key, value) {
  db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(key, String(value))
}

export function magnetOf(infohash, name) {
  const base = `magnet:?xt=urn:btih:${infohash}`
  return name ? `${base}&dn=${encodeURIComponent(name)}` : base
}

const stmtUpsert = db.prepare(`
INSERT INTO torrents (infohash, name, size, files, seeders, leechers, category, source, magnet, detail, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(infohash) DO UPDATE SET
  name       = CASE WHEN excluded.name <> ''     THEN excluded.name     ELSE torrents.name END,
  size       = CASE WHEN excluded.size > 0        THEN excluded.size     ELSE torrents.size END,
  files      = CASE WHEN excluded.files > 0       THEN excluded.files    ELSE torrents.files END,
  seeders    = CASE WHEN excluded.seeders > 0     THEN excluded.seeders  ELSE torrents.seeders END,
  leechers   = CASE WHEN excluded.leechers > 0    THEN excluded.leechers ELSE torrents.leechers END,
  category   = CASE WHEN excluded.category <> ''  THEN excluded.category ELSE torrents.category END,
  magnet     = CASE WHEN excluded.magnet <> ''    THEN excluded.magnet   ELSE torrents.magnet END,
  detail     = CASE WHEN excluded.detail <> '{}'  THEN excluded.detail   ELSE torrents.detail END,
  updated_at = excluded.updated_at
`)

const stmtTag = db.prepare('INSERT OR IGNORE INTO torrent_tags (infohash, tag) VALUES (?, ?)')

export function normalizeHash(hash) {
  const h = String(hash || '').trim().toUpperCase()
  if (/^[0-9A-F]{40}$/.test(h)) return h
  const m = h.match(/^([A-Z2-7]{32})$/)
  if (m) return base32ToHex(m[1])
  return ''
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32ToHex(s) {
  let bits = ''
  for (const ch of s) {
    const i = B32.indexOf(ch)
    if (i < 0) return ''
    bits += i.toString(2).padStart(5, '0')
  }
  let hex = ''
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
  return hex.toUpperCase().padEnd(40, '0').slice(0, 40)
}

export function upsertTorrent(t, tags = []) {
  const hash = normalizeHash(t.infohash)
  if (!hash) return false
  const ts = now()
  stmtUpsert.run(
    hash,
    t.name || '',
    Math.max(0, Number(t.size) || 0),
    Math.max(0, Number(t.files) || 0),
    Math.max(0, Number(t.seeders) || 0),
    Math.max(0, Number(t.leechers) || 0),
    t.category || '',
    t.source || '',
    t.magnet || magnetOf(hash, t.name || ''),
    typeof t.detail === 'string' ? t.detail : JSON.stringify(t.detail || {}),
    ts,
    ts
  )
  for (const tag of tags) if (tag) stmtTag.run(hash, tag)
  return true
}

export function tagTorrent(infohash, tag) {
  const hash = normalizeHash(infohash)
  if (!hash || !tag) return false
  stmtTag.run(hash, tag)
  return true
}

export function getTorrent(infohash) {
  const hash = normalizeHash(infohash)
  if (!hash) return null
  const row = db.prepare('SELECT * FROM torrents WHERE infohash = ?').get(hash)
  if (!row) return null
  row.tags = db.prepare('SELECT tag FROM torrent_tags WHERE infohash = ?').all(hash).map((r) => r.tag)
  row.archived = !!db.prepare('SELECT 1 FROM archive WHERE infohash = ?').get(hash)
  return row
}

export function archiveTorrent(infohash, note = '') {
  const hash = normalizeHash(infohash)
  if (!hash) return false
  db.prepare(
    'INSERT INTO archive (infohash, note, saved_at) VALUES (?, ?, ?) ON CONFLICT(infohash) DO UPDATE SET note = excluded.note'
  ).run(hash, note, now())
  return true
}

export function unarchiveTorrent(infohash) {
  db.prepare('DELETE FROM archive WHERE infohash = ?').run(normalizeHash(infohash))
}

export function listArchive({ q = '', limit = 100, offset = 0 } = {}) {
  const like = `%${q}%`
  const rows = db
    .prepare(
      `SELECT t.*, a.note AS note, a.saved_at AS saved_at
         FROM archive a LEFT JOIN torrents t ON t.infohash = a.infohash
        WHERE (a.note LIKE ? OR IFNULL(t.name,'') LIKE ? OR a.infohash LIKE ?)
        ORDER BY a.saved_at DESC LIMIT ? OFFSET ?`
    )
    .all(like, like, like, limit, offset)
  const total = db
    .prepare(
      `SELECT COUNT(*) AS c FROM archive a LEFT JOIN torrents t ON t.infohash = a.infohash
        WHERE (a.note LIKE ? OR IFNULL(t.name,'') LIKE ? OR a.infohash LIKE ?)`
    )
    .get(like, like, like).c
  return { rows, total }
}

export function listMarket({ tag = '', q = '', limit = 50, offset = 0, sort = 'new' } = {}) {
  const like = `%${q}%`
  const order =
    sort === 'seeders'
      ? 't.seeders DESC, t.updated_at DESC'
      : sort === 'size'
        ? 't.size DESC'
        : 't.updated_at DESC, t.seeders DESC'
  const tagClause = tag && tag !== 'all' ? 'EXISTS(SELECT 1 FROM torrent_tags g WHERE g.infohash = t.infohash AND g.tag = ?)' : '1=1'
  const args = tag && tag !== 'all' ? [tag] : []
  const rows = db
    .prepare(
      `SELECT t.*, EXISTS(SELECT 1 FROM archive a WHERE a.infohash = t.infohash) AS archived
         FROM torrents t
        WHERE ${tagClause} AND (t.name LIKE ? OR t.infohash LIKE ?)
        ORDER BY ${order} LIMIT ? OFFSET ?`
    )
    .all(...args, like, like, limit, offset)
  const total = db
    .prepare(`SELECT COUNT(*) AS c FROM torrents t WHERE ${tagClause} AND (t.name LIKE ? OR t.infohash LIKE ?)`)
    .get(...args, like, like).c
  return { rows, total }
}

export function tagCounts() {
  const rows = db.prepare('SELECT tag, COUNT(*) AS c FROM torrent_tags GROUP BY tag').all()
  return Object.fromEntries(rows.map((r) => [r.tag, r.c]))
}

export function stats() {
  const total = db.prepare('SELECT COUNT(*) AS c FROM torrents').get().c
  const archived = db.prepare('SELECT COUNT(*) AS c FROM archive').get().c
  const shares = db.prepare('SELECT COUNT(*) AS c FROM shares WHERE shared = 1').get().c
  const feeds = db.prepare('SELECT COUNT(*) AS c FROM feeds WHERE enabled = 1').get().c
  return { total, archived, shares, feeds, tags: tagCounts() }
}

export function addFeed(url, title = '') {
  try {
    db.prepare('INSERT INTO feeds (url, title) VALUES (?, ?) ON CONFLICT(url) DO UPDATE SET enabled = 1').run(url, title)
    return true
  } catch {
    return false
  }
}

export function listFeeds() {
  return db.prepare('SELECT * FROM feeds ORDER BY id').all()
}

export function removeFeed(id) {
  db.prepare('DELETE FROM feeds WHERE id = ?').run(id)
}

export function touchFeed(id, error = '') {
  db.prepare('UPDATE feeds SET last_fetch = ?, last_error = ? WHERE id = ?').run(now(), error, id)
}

export function addShare(infohash, filePath = '') {
  const hash = normalizeHash(infohash)
  if (!hash) return false
  db.prepare(
    'INSERT INTO shares (infohash, path, shared, added_at) VALUES (?, ?, 1, ?) ON CONFLICT(infohash) DO UPDATE SET path = excluded.path, shared = 1'
  ).run(hash, filePath, now())
  stmtTag.run(hash, 'mine')
  return true
}

export function listShares() {
  return db
    .prepare(
      `SELECT s.*, IFNULL(t.name,'') AS name, IFNULL(t.size,0) AS size
         FROM shares s LEFT JOIN torrents t ON t.infohash = s.infohash
        ORDER BY s.added_at DESC`
    )
    .all()
}

export function removeShare(infohash) {
  const hash = normalizeHash(infohash)
  db.prepare('DELETE FROM shares WHERE infohash = ?').run(hash)
  db.prepare('DELETE FROM torrent_tags WHERE infohash = ? AND tag = ?').run(hash, 'mine')
}

export function listTrackers(onlyEnabled = false) {
  return db.prepare(`SELECT * FROM trackers ${onlyEnabled ? 'WHERE enabled = 1' : ''} ORDER BY url`).all()
}

export function addTracker(url) {
  db.prepare('INSERT INTO trackers (url) VALUES (?) ON CONFLICT(url) DO UPDATE SET enabled = 1').run(url)
}

export function removeTracker(url) {
  db.prepare('DELETE FROM trackers WHERE url = ?').run(url)
}

export function touchTracker(url, ok, error = '') {
  db.prepare('UPDATE trackers SET last_ok = ?, last_error = ? WHERE url = ?').run(ok ? now() : 0, error, url)
}
