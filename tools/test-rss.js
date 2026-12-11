// Quick check: parse a feed and store its torrents.
// Usage: node tools/test-rss.js [feedUrl]
import { parseFeed, pullFeed } from '../server/sources/rss.js'
import { listFeeds } from '../server/db.js'

const url = process.argv[2] || 'https://mikanime.tv/RSS/Classic'

const res = await fetch(url, { headers: { 'User-Agent': 'seedmarket/1.0' } })
const xml = await res.text()
const items = parseFeed(xml)
console.log('http', res.status, 'bytes', xml.length, 'items', items.length)
console.log(JSON.stringify(items.slice(0, 3), null, 2))

const stored = await pullFeed({ url })
console.log('stored', stored, 'feeds in db:', listFeeds().length)
