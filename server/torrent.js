import bencode from 'bencode'
import crypto from 'node:crypto'

/** bencode@4 returns Uint8Array for binary strings — normalize to text. */
function toStr(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8')
  return String(value)
}

/** Decode a .torrent buffer into the fields the market needs. */
export function parseTorrent(buf) {
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  const meta = bencode.decode(raw)
  if (!meta || !meta.info) throw new Error('not a torrent file')
  const info = meta.info
  const infohash = crypto.createHash('sha1').update(bencode.encode(info)).digest('hex').toUpperCase()
  const name = toStr(info['name.utf-8'] || info.name)

  let size = 0
  let files = 0
  if (info.files && info.files.length) {
    files = info.files.length
    for (const f of info.files) size += Number(f.length) || 0
  } else {
    files = 1
    size = Number(info.length) || 0
  }

  const trackers = []
  const pushTracker = (v) => {
    const s = toStr(v)
    if (s && !trackers.includes(s)) trackers.push(s)
  }
  if (meta.announce) pushTracker(meta.announce)
  if (meta['announce-list']) for (const tier of meta['announce-list']) for (const t of tier) pushTracker(t)

  return { infohash, name, size, files, trackers }
}

export function magnetOf(infohash, name) {
  return name
    ? `magnet:?xt=urn:btih:${infohash}&dn=${encodeURIComponent(name)}`
    : `magnet:?xt=urn:btih:${infohash}`
}
