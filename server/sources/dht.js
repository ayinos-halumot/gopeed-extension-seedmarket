/**
 * Real DHT collector (BEP 5). Reports its own state honestly: if the local network
 * blocks outbound UDP there is no way around it, and the UI shows that instead of
 * pretending the tab is empty.
 */
import DHT from 'bittorrent-dht'
import { upsertTorrent, normalizeHash, magnetOf, kvSet, kvGet } from '../db.js'
import { search as indexPathSearch } from './publicIndex.js'

// bittorrent-dht expects "host:port" strings, not [host, port] tuples.
const BOOTSTRAP = [
  'router.bittorrent.com:6881',
  'dht.transmissionbt.com:6881',
  'router.utorrent.com:6881',
  'dht.libtorrent.org:25401',
  '91.121.59.153:6881',
  '82.221.103.244:6881',
  '87.98.162.88:6881',
  '130.79.20.1:6881',
  '5.9.252.26:6881',
  '67.215.246.10:6881'
]

export const dhtState = {
  running: false,
  enabled: kvGet('dht.enabled', '0') === '1',
  nodes: 0,
  infohashSeen: 0,
  announced: 0,
  stored: 0,
  lastError: '',
  startedAt: 0
}

let dht = null
const pending = new Map() // infohash -> {seenAt}
let flushTimer = null

function ensureSearchQueue(hash) {
  if (pending.size > 4000) return
  if (!pending.has(hash)) pending.set(hash, { seenAt: Date.now() })
}

/** Resolve names for collected infohashes through the public index (cheap, HTTP only). */
async function flushPending(limit = 8) {
  const hashes = [...pending.keys()].slice(0, limit)
  if (!hashes.length) return 0
  let stored = 0
  for (const hash of hashes) {
    pending.delete(hash)
    try {
      const rows = await indexPathSearch(hash)
      const hit = rows.find((r) => r.infohash === hash)
      if (hit) {
        upsertTorrent(
          {
            infohash: hash,
            name: hit.name,
            size: hit.size,
            files: hit.files,
            seeders: hit.seeders,
            leechers: hit.leechers,
            category: hit.category,
            source: 'dht',
            magnet: magnetOf(hash, hit.name),
            detail: { via: 'dht', indexId: hit.indexId }
          },
          ['dht']
        )
        stored++
      } else {
        // still keep it: an infohash without a name is a valid magnet target
        upsertTorrent(
          { infohash: hash, name: '', source: 'dht', magnet: magnetOf(hash, ''), detail: { via: 'dht' } },
          ['dht']
        )
      }
    } catch (err) {
      dhtState.lastError = err.message
    }
  }
  dhtState.stored += stored
  return stored
}

export function startDht() {
  if (dht) return dhtState
  dhtState.startedAt = Date.now()
  dhtState.lastError = ''
  try {
    dht = new DHT({ bootstrap: BOOTSTRAP, concurrency: 16 })
  } catch (err) {
    dhtState.lastError = err.message
    return dhtState
  }

  dht.on('error', (err) => {
    dhtState.lastError = err.message
  })
  dht.on('warning', () => {})
  dht.on('announce', (peer, infoHash) => {
    dhtState.announced++
    dhtState.infohashSeen++
    ensureSearchQueue(normalizeHash(infoHash.toString('hex')))
  })
  dht.on('peer', (peer, infoHash) => {
    dhtState.infohashSeen++
    ensureSearchQueue(normalizeHash(infoHash.toString('hex')))
  })

  dht.listen(0, () => {
    dhtState.running = true
  })

  const watch = setInterval(() => {
    try {
      dhtState.nodes = dht.nodes ? dht.nodes.toArray().length : 0
    } catch {
      dhtState.nodes = 0
    }
  }, 3000)
  watch.unref?.()

  flushTimer = setInterval(() => {
    flushPending(8).catch(() => {})
  }, 15000)
  flushTimer.unref?.()

  kvSet('dht.enabled', '1')
  dhtState.enabled = true
  return dhtState
}

export function stopDht() {
  if (flushTimer) clearInterval(flushTimer)
  flushTimer = null
  if (dht) {
    try {
      dht.destroy()
    } catch {}
    dht = null
  }
  dhtState.running = false
  dhtState.nodes = 0
  kvSet('dht.enabled', '0')
  dhtState.enabled = false
  return dhtState
}

export function dhtDiagnostics() {
  return { ...dhtState, pending: pending.size }
}

/** Actively look up peers for one infohash (used by the detail view). */
export function lookupPeers(infohash, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!dht) return resolve([])
    const peers = []
    const hash = Buffer.from(infohash, 'hex')
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve(peers)
    }
    try {
      const stream = dht.findPeers(hash)
      stream.on('data', (p) => peers.push(`${p.host}:${p.port}`))
      stream.on('end', finish)
      stream.on('error', finish)
    } catch {
      finish()
    }
    setTimeout(finish, timeoutMs)
  })
}
