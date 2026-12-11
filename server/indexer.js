/** Background collection loop: index crawl, RSS pull, tracker scrape, local scan. */
import { upsertTorrent, addFeed, listFeeds, touchFeed, kvGet, kvSet, magnetOf } from './db.js'
import { fetchTop, search as indexSearch } from './sources/publicIndex.js'
import { pullFeed, DEFAULT_FEEDS } from './sources/rss.js'
import { refreshTrackerTag, seedDefaultTrackers } from './sources/tracker.js'
import { scanTorrentDir } from './sources/mine.js'
import { startDht, dhtState } from './sources/dht.js'

export const indexState = {
  running: false,
  lastIndexAt: 0,
  lastRssAt: 0,
  lastTrackerAt: 0,
  lastScanAt: 0,
  lastError: '',
  addedIndex: 0,
  addedRss: 0,
  aliveTracker: 0
}

function storeIndexRows(rows, source = 'index', tag = 'index') {
  const allowAdult = kvGet('index.allowAdult', '0') === '1'
  let n = 0
  for (const row of rows) {
    if (row.adult && !allowAdult) continue
    upsertTorrent(
      {
        infohash: row.infohash,
        name: row.name,
        size: row.size,
        files: row.files,
        seeders: row.seeders,
        leechers: row.leechers,
        category: row.category,
        source,
        magnet: magnetOf(row.infohash, row.name),
        detail: { via: source, indexId: row.indexId }
      },
      [tag]
    )
    n++
  }
  return n
}

/** Seed the store with the current top list so the UI is never empty on first run. */
export async function bootstrap() {
  seedDefaultTrackers()
  if (!listFeeds().length) for (const f of DEFAULT_FEEDS) addFeed(f.url, f.title)
  if (kvGet('bootstrapped') === '1') return
  try {
    const rows = await fetchTop(null, 400)
    indexState.addedIndex = storeIndexRows(rows)
    kvSet('bootstrapped', '1')
    indexState.lastIndexAt = Date.now()
  } catch (err) {
    indexState.lastError = err.message
  }
}

export async function refreshIndex() {
  try {
    const rows = await fetchTop(null, 400)
    indexState.addedIndex = storeIndexRows(rows)
    indexState.lastIndexAt = Date.now()
    indexState.lastError = ''
    return { added: indexState.addedIndex }
  } catch (err) {
    indexState.lastError = err.message
    return { added: 0, error: err.message }
  }
}

export async function refreshRss() {
  const feeds = listFeeds().filter((f) => f.enabled)
  let added = 0
  for (const feed of feeds) {
    try {
      added += await pullFeed(feed)
      touchFeed(feed.id, '')
    } catch (err) {
      touchFeed(feed.id, err.message)
    }
  }
  indexState.addedRss = added
  indexState.lastRssAt = Date.now()
  return { added }
}

export async function refreshTracker() {
  try {
    const res = await refreshTrackerTag(12)
    indexState.aliveTracker = res.alive
    indexState.lastTrackerAt = Date.now()
    return res
  } catch (err) {
    indexState.lastError = err.message
    return { checked: 0, alive: 0, error: err.message }
  }
}

export function refreshScan() {
  const res = scanTorrentDir()
  indexState.lastScanAt = Date.now()
  return res
}

export async function searchAll(q) {
  const rows = await indexSearch(q)
  return storeIndexRows(rows)
}

export function startLoops() {
  if (indexState.running) return
  indexState.running = true
  if (kvGet('dht.enabled') === '1') startDht()

  const every = (ms, fn) => {
    const t = setInterval(() => fn().catch(() => {}), ms)
    t.unref?.()
    return t
  }
  every(10 * 60 * 1000, refreshIndex)
  every(30 * 60 * 1000, refreshRss)
  every(25 * 60 * 1000, refreshTracker)
  every(60 * 60 * 1000, async () => refreshScan())
}

export function schedulerState() {
  return { ...indexState, dht: dhtState }
}
