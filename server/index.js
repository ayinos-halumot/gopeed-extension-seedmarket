import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  db,
  stats,
  listMarket,
  listArchive,
  archiveTorrent,
  unarchiveTorrent,
  getTorrent,
  addFeed,
  listFeeds,
  removeFeed,
  listTrackers,
  addTracker,
  removeTracker,
  listShares,
  removeShare,
  upsertTorrent,
  magnetOf,
  kvGet,
  kvSet,
  dataDir
} from './db.js'
import * as gopeed from './gopeed.js'
import {
  bootstrap,
  startLoops,
  refreshIndex,
  refreshRss,
  refreshTracker,
  refreshScan,
  searchAll,
  schedulerState
} from './indexer.js'
import { scanTorrentDir, importFromGopeed, torrentDir } from './sources/mine.js'
import { checkTracker } from './sources/tracker.js'
import { startDht, stopDht, dhtDiagnostics, lookupPeers } from './sources/dht.js'
import { CATEGORIES } from './sources/publicIndex.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const webDir = path.join(here, '..', 'web')
const PORT = Number(process.env.SEEDMARKET_PORT || 7788)
const HOST = process.env.SEEDMARKET_HOST || '127.0.0.1'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
}

function send(res, code, data, headers = {}) {
  const body = JSON.stringify(data)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(body)
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const type = MIME[ext] || 'application/octet-stream'
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' })
    res.end(buf)
  })
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2 * 1024 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('请求体不是合法 JSON')
  }
}

function openInBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    }
    return true
  } catch {
    return false
  }
}

function marketRow(row) {
  return {
    infohash: row.infohash,
    name: row.name,
    size: row.size,
    files: row.files,
    seeders: row.seeders,
    leechers: row.leechers,
    category: row.category,
    source: row.source,
    magnet: row.magnet || magnetOf(row.infohash, row.name),
    updatedAt: row.updated_at,
    savedAt: row.saved_at || 0,
    note: row.note || '',
    archived: row.archived !== undefined ? !!row.archived : !!row.saved_at
  }
}

const TABS = ['mine', 'share', 'rss', 'dht', 'tracker']

async function handleApi(req, res, url) {
  const p = url.pathname
  const q = url.searchParams

  if (p === '/api/state' && req.method === 'GET') {
    let gopeedInfo = null
    let gopeedError = ''
    try {
      gopeedInfo = await gopeed.info()
    } catch (err) {
      gopeedError = err.message
    }
    return send(res, 200, {
      ok: true,
      data: {
        stats: stats(),
        scheduler: schedulerState(),
        dht: dhtDiagnostics(),
        gopeed: { url: gopeed.baseUrl(), online: !!gopeedInfo, info: gopeedInfo, error: gopeedError },
        tabs: TABS,
        categories: CATEGORIES,
        torrentDir: torrentDir(),
        dataDir,
        version: '0.1.0-dev1'
      }
    })
  }

  if (p === '/api/market' && req.method === 'GET') {
    const tag = q.get('tab') || 'share'
    const mapped = tag === 'share' ? 'index' : tag
    const result = listMarket({
      tag: mapped,
      q: q.get('q') || '',
      limit: Math.min(200, Number(q.get('limit') || 50)),
      offset: Number(q.get('offset') || 0),
      sort: q.get('sort') || 'new'
    })
    return send(res, 200, { ok: true, data: { total: result.total, rows: result.rows.map(marketRow) } })
  }

  if (p === '/api/archive' && req.method === 'GET') {
    const result = listArchive({
      q: q.get('q') || '',
      limit: Math.min(200, Number(q.get('limit') || 100)),
      offset: Number(q.get('offset') || 0)
    })
    return send(res, 200, { ok: true, data: { total: result.total, rows: result.rows.map(marketRow) } })
  }

  if (p === '/api/archive' && req.method === 'POST') {
    const body = await readBody(req)
    if (!body.infohash) return send(res, 400, { ok: false, error: '缺少 infohash' })
    archiveTorrent(body.infohash, body.note || '')
    return send(res, 200, { ok: true })
  }

  if (p === '/api/archive' && req.method === 'DELETE') {
    unarchiveTorrent(q.get('infohash') || '')
    return send(res, 200, { ok: true })
  }

  if (p === '/api/torrent' && req.method === 'GET') {
    const row = getTorrent(q.get('infohash') || '')
    if (!row) return send(res, 404, { ok: false, error: '未找到该种子' })
    let peers = []
    if (q.get('peers') === '1') {
      try {
        peers = await lookupPeers(row.infohash)
      } catch {}
    }
    return send(res, 200, { ok: true, data: { ...row, peers } })
  }

  if (p === '/api/shares' && req.method === 'GET') {
    const rows = listShares()
    return send(res, 200, {
      ok: true,
      data: { total: rows.length, rows: rows.map((r) => ({ ...r, magnet: magnetOf(r.infohash, r.name) })) }
    })
  }

  if (p === '/api/shares' && req.method === 'POST') {
    const body = await readBody(req)
    if (body.scan) {
      const result = scanTorrentDir()
      return send(res, 200, { ok: true, data: result })
    }
    if (body.fromGopeed) {
      const result = await importFromGopeed()
      return send(res, 200, { ok: true, data: result })
    }
    if (body.magnet) {
      const m = String(body.magnet).match(/xt=urn:btih:([a-zA-Z0-9]+)/i)
      if (!m) return send(res, 400, { ok: false, error: '磁力链接无效' })
      const hash = m[1].toUpperCase()
      upsertTorrent(
        { infohash: hash, name: body.name || '', source: 'mine', magnet: body.magnet, detail: { from: 'manual' } },
        ['mine']
      )
      db.prepare(
        'INSERT INTO shares (infohash, path, shared, added_at) VALUES (?, ?, 1, ?) ON CONFLICT(infohash) DO UPDATE SET shared = 1'
      ).run(hash, '', Date.now())
      return send(res, 200, { ok: true, data: { infohash: hash } })
    }
    return send(res, 400, { ok: false, error: '需要 scan / fromGopeed / magnet 之一' })
  }

  if (p === '/api/shares' && req.method === 'DELETE') {
    removeShare(q.get('infohash') || '')
    return send(res, 200, { ok: true })
  }

  if (p === '/api/feeds' && req.method === 'GET') {
    return send(res, 200, { ok: true, data: listFeeds() })
  }

  if (p === '/api/feeds' && req.method === 'POST') {
    const body = await readBody(req)
    if (!/^https?:\/\//i.test(body.url || '')) return send(res, 400, { ok: false, error: '需要 http(s) 订阅地址' })
    addFeed(body.url, body.title || '')
    const result = await refreshRss()
    return send(res, 200, { ok: true, data: result })
  }

  if (p === '/api/feeds' && req.method === 'DELETE') {
    removeFeed(Number(q.get('id') || 0))
    return send(res, 200, { ok: true })
  }

  if (p === '/api/trackers' && req.method === 'GET') {
    return send(res, 200, { ok: true, data: listTrackers() })
  }

  if (p === '/api/trackers' && req.method === 'POST') {
    const body = await readBody(req)
    if (body.checkAll) {
      const rows = listTrackers()
      const out = []
      for (const t of rows) out.push({ url: t.url, ok: await checkTracker(t.url) })
      return send(res, 200, { ok: true, data: out })
    }
    if (!/^(https?|udp):\/\//i.test(body.url || '')) return send(res, 400, { ok: false, error: 'tracker 地址无效' })
    addTracker(body.url)
    return send(res, 200, { ok: true })
  }

  if (p === '/api/trackers' && req.method === 'DELETE') {
    removeTracker(q.get('url') || '')
    return send(res, 200, { ok: true })
  }

  if (p === '/api/download' && req.method === 'POST') {
    const body = await readBody(req)
    const row = getTorrent(body.infohash || '')
    const url2 = body.magnet || row?.magnet || magnetOf(String(body.infohash || '').toUpperCase(), row?.name || '')
    if (!/^magnet:/.test(url2)) return send(res, 400, { ok: false, error: '种子链接无效' })
    try {
      const taskId = await gopeed.createTask(url2, body.name || row?.name || '')
      return send(res, 200, { ok: true, data: { taskId } })
    } catch (err) {
      return send(res, 502, { ok: false, error: `Gopeed 未响应：${err.message}` })
    }
  }

  if (p === '/api/refresh' && req.method === 'POST') {
    const body = await readBody(req)
    const what = body.what || 'index'
    if (what === 'index') return send(res, 200, { ok: true, data: await refreshIndex() })
    if (what === 'rss') return send(res, 200, { ok: true, data: await refreshRss() })
    if (what === 'tracker') return send(res, 200, { ok: true, data: await refreshTracker() })
    if (what === 'scan') return send(res, 200, { ok: true, data: refreshScan() })
    if (what === 'search') return send(res, 200, { ok: true, data: { added: await searchAll(body.q || '') } })
    return send(res, 400, { ok: false, error: '未知的刷新类型' })
  }

  if (p === '/api/dht' && req.method === 'POST') {
    const body = await readBody(req)
    const state = body.action === 'stop' ? stopDht() : startDht()
    return send(res, 200, { ok: true, data: state })
  }

  if (p === '/api/settings' && req.method === 'POST') {
    const body = await readBody(req)
    if (!body.key) return send(res, 400, { ok: false, error: '缺少 key' })
    kvSet(body.key, body.value)
    return send(res, 200, { ok: true })
  }

  if (p === '/api/entry' && req.method === 'GET') {
    const label = q.get('label') || '已打开'
    const text = [
      '种子市场 ' + label + '。',
      '',
      '界面地址：http://' + HOST + ':' + PORT + '/',
      '',
      '如果浏览器没有自动弹出，把上面的地址复制到浏览器打开。',
      '关闭本提示文件即可，不需要保留。'
    ].join('\r\n')
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(text) })
    res.end(text)
    return
  }

  if (p === '/api/open' && (req.method === 'POST' || req.method === 'GET')) {
    const target = `http://${HOST}:${PORT}/`
    openInBrowser(target)
    return send(res, 200, { ok: true, data: { opened: target } })
  }

  if (p === '/api/ping' && req.method === 'GET') {
    return send(res, 200, { ok: true, data: { app: 'seedmarket', version: '0.1.0-dev1' } })
  }

  return send(res, 404, { ok: false, error: '未知接口' })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`)
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url)
      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return sendFile(res, path.join(webDir, 'index.html'))
    }
    const safe = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '')
    const target = path.join(webDir, safe)
    if (!target.startsWith(webDir)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    return sendFile(res, target)
  } catch (err) {
    send(res, 500, { ok: false, error: err.message })
  }
})

server.listen(PORT, HOST, async () => {
  console.log(`[seedmarket] listening on http://${HOST}:${PORT}`)
  console.log(`[seedmarket] data dir: ${dataDir}`)
  try {
    await bootstrap()
    startLoops()
    refreshTracker().catch(() => {})
  } catch (err) {
    console.error('[seedmarket] bootstrap failed:', err.message)
  }
})

process.on('SIGINT', () => {
  server.close(() => process.exit(0))
})
