/**
 * Tracker source. Two jobs:
 *  1. Verify trackers (HTTP only — UDP trackers cannot be scraped from Node).
 *  2. Scrape swarm counts for stored torrents and tag the live ones as "tracker" torrents.
 */
import bencode from 'bencode'
import crypto from 'node:crypto'
import { db, listTrackers, tagTorrent, touchTracker, upsertTorrent, magnetOf } from '../db.js'

export const DEFAULT_TRACKERS = [
  'http://1337.abcvg.info:80/announce',
  'http://tracker.opentrackr.org:1337/announce',
  'http://open.tracker.cl:1337/announce',
  'http://tracker.openbittorrent.com:80/announce',
  'http://tr.bangumi.moe:6969/announce',
  'http://t.nyaatracker.com/announce'
]

export function seedDefaultTrackers() {
  for (const url of DEFAULT_TRACKERS) {
    db.prepare('INSERT OR IGNORE INTO trackers (url) VALUES (?)').run(url)
  }
}

function scrapeUrl(announceUrl) {
  if (!/^https?:\/\//i.test(announceUrl)) return ''
  return announceUrl.replace(/\/announce([^/]*)$/i, '/scrape$1')
}

function infoHashBytes(infohashHex) {
  return Buffer.from(infohashHex, 'hex')
}

/** HTTP scrape of a single tracker for a single torrent. */
export async function scrape(announceUrl, infohashHex, timeoutMs = 12000) {
  const url = scrapeUrl(announceUrl)
  if (!url) throw new Error('非 HTTP tracker，无法 scrape')
  const query = `${url}${url.includes('?') ? '&' : '?'}info_hash=${encodeURIComponent(infoHashBytes(infohashHex).toString('binary'))}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(query, { signal: ctrl.signal, headers: { 'User-Agent': 'seedmarket/1.0' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const decoded = bencode.decode(buf)
    const files = decoded.files || {}
    const key = Object.keys(files)[0]
    if (!key) return { seeders: 0, leechers: 0 }
    const entry = files[key]
    return { seeders: Number(entry.complete) || 0, leechers: Number(entry.incomplete) || 0 }
  } finally {
    clearTimeout(timer)
  }
}

export async function checkTracker(announceUrl) {
  // A scrape without info_hash is not always supported; use a random hash as a liveness probe.
  const probe = crypto.randomBytes(20).toString('hex').toUpperCase()
  try {
    await scrape(announceUrl, probe, 8000)
    touchTracker(announceUrl, true)
    return true
  } catch (err) {
    touchTracker(announceUrl, false, err.message)
    return false
  }
}

/**
 * Scrape recent torrents against all enabled HTTP trackers.
 * Torrents with a live swarm get the `tracker` tag and refreshed seeder counts.
 */
export async function refreshTrackerTag(limit = 12) {
  const trackers = listTrackers(true).filter((t) => /^https?:\/\//i.test(t.url))
  if (!trackers.length) return { checked: 0, alive: 0 }

  const rows = db
    .prepare(
      `SELECT * FROM torrents
        WHERE updated_at > 0
        ORDER BY updated_at DESC
        LIMIT ?`
    )
    .all(limit)

  let alive = 0
  let checked = 0
  for (const row of rows) {
    checked++
    for (const tracker of trackers) {
      try {
        const { seeders, leechers } = await scrape(tracker.url, row.infohash)
        if (seeders + leechers > 0) {
          tagTorrent(row.infohash, 'tracker')
          upsertTorrent(
            {
              infohash: row.infohash,
              name: row.name,
              size: row.size,
              files: row.files,
              seeders: Math.max(seeders, row.seeders),
              leechers: Math.max(leechers, row.leechers),
              source: 'tracker',
              magnet: row.magnet || magnetOf(row.infohash, row.name),
              detail: { ...safeJSON(row.detail), tracker: tracker.url }
            },
            ['tracker']
          )
          touchTracker(tracker.url, true)
          alive++
          break
        }
        touchTracker(tracker.url, true)
      } catch (err) {
        touchTracker(tracker.url, false, err.message)
      }
    }
  }
  return { checked, alive }
}

function safeJSON(text) {
  try {
    return JSON.parse(text || '{}')
  } catch {
    return {}
  }
}
