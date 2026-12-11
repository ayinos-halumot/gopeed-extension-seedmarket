/**
 * RSS source: subscribe to feeds, pull magnets / .torrent enclosures, store them.
 * Nothing here needs DHT — it is plain HTTP, so it works on any network.
 */
import { parseTorrent } from '../torrent.js'
import { upsertTorrent, tagTorrent, normalizeHash, magnetOf } from '../db.js'

function pick(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))
  if (!m) return ''
  return m[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim()
}

function pickAttr(block, tag, attr) {
  const re = new RegExp(`<${tag}[^>]*\\b${attr}=["']([^"']+)["'][^>]*>`, 'i')
  const m = block.match(re)
  return m ? m[1].trim() : ''
}

export function parseFeed(xml) {
  const items = []
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || xml.match(/<entry[\s\S]*?<\/entry>/gi) || []
  for (const block of blocks) {
    const title = pick(block, 'title')
    const link = pick(block, 'link') || pickAttr(block, 'link', 'href')
    const enclosure = pickAttr(block, 'enclosure', 'url')
    const guid = pick(block, 'guid') || pick(block, 'id')
    let magnet = ''
    const magnetMatch = (block.match(/magnet:\?[^"'\s<>]+/i) || [])[0]
    if (magnetMatch) magnet = magnetMatch
    const torrentUrl = [enclosure, link, guid].find((u) => /\.torrent(\?|$)/i.test(u || '')) || ''
    if (!magnet && !torrentUrl) continue
    items.push({ title, link, magnet, torrentUrl })
  }
  return items
}

export function infohashFromMagnet(magnet) {
  const m = String(magnet).match(/xt=urn:btih:([a-zA-Z0-9]+)/i)
  return m ? normalizeHash(m[1]) : ''
}

async function fetchText(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 20000)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'seedmarket/1.0', Accept: 'application/rss+xml, application/xml, text/xml, */*' }
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchTorrentBuffer(url) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 25000)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'seedmarket/1.0' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}

/** Pull one feed and store its torrents. Returns how many entries were added. */
export async function pullFeed(feed) {
  const xml = await fetchText(feed.url)
  const items = parseFeed(xml)
  let added = 0
  for (const item of items) {
    try {
      if (item.magnet) {
        const hash = infohashFromMagnet(item.magnet)
        if (!hash) continue
        upsertTorrent(
          {
            infohash: hash,
            name: item.title,
            source: 'rss',
            magnet: item.magnet,
            detail: { feed: feed.url, link: item.link }
          },
          ['rss']
        )
        added++
        continue
      }
      if (item.torrentUrl) {
        const buf = await fetchTorrentBuffer(item.torrentUrl)
        const parsed = parseTorrent(buf)
        const tags = ['rss']
        // a torrent that carries announce-list is also a "tracker torrent"
        if (parsed.trackers.length) tags.push('tracker')
        upsertTorrent(
          {
            infohash: parsed.infohash,
            name: parsed.name || item.title,
            size: parsed.size,
            files: parsed.files,
            source: 'rss',
            magnet: magnetOf(parsed.infohash, parsed.name || item.title),
            detail: { feed: feed.url, link: item.link, trackers: parsed.trackers }
          },
          tags
        )
        added++
      }
    } catch {
      // one bad item must not abort the whole feed
    }
  }
  return added
}

export const DEFAULT_FEEDS = [{ url: 'https://mikanime.tv/RSS/Classic', title: '蜜柑计划（动漫）' }]
