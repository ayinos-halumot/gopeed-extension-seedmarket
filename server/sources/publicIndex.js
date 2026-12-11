/**
 * Public index source (The Pirate Bay's apibay JSON API).
 * This is what fills the "他人共享 (others' shares)" tab: torrents published on a
 * public index, discovered the same way a shared-torrent list works — name + size + infohash.
 */
const BASE = 'https://apibay.org'

const CATEGORY = {
  1: '音频',
  2: '视频',
  3: '软件',
  4: '游戏',
  5: '成人',
  6: '其他',
  101: '音乐',
  102: '有声书',
  103: '音效',
  104: '无损音乐',
  199: '其他音频',
  201: '电影',
  202: 'DVD',
  203: 'MV',
  204: '短片',
  205: '剧集',
  206: '掌上视频',
  207: '高清电影',
  208: '高清剧集',
  209: '3D',
  301: 'Windows 软件',
  302: 'Mac 软件',
  303: 'Unix 软件',
  304: '掌上软件',
  305: 'iOS 软件',
  306: 'Android 软件',
  399: '其他平台',
  401: 'PC 游戏',
  402: 'Mac 游戏',
  403: 'PS 游戏',
  404: 'Xbox 游戏',
  405: 'Wii 游戏',
  406: '掌机游戏',
  407: 'iOS 游戏',
  408: 'Android 游戏',
  499: '其他游戏',
  601: '电子书',
  602: '漫画',
  603: '图片',
  604: '封面',
  605: '3D 模型',
  699: '其他'
}

export function categoryName(id) {
  const n = Number(id)
  if (!n) return '其他'
  if (CATEGORY[n]) return CATEGORY[n]
  if (n >= 500 && n < 600) return '成人'
  return '其他'
}

/** 5xx is TPB's adult bucket; the market hides it unless the user opts in. */
export function isAdult(id) {
  const n = Number(id)
  return n >= 500 && n < 600
}

async function getJSON(url, timeoutMs = 20000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'seedmarket/1.0', Accept: 'application/json' }
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

function isNoise(item) {
  return !item || !item.info_hash || item.info_hash === '0000000000000000000000000000000000000000'
}

export function mapRow(row) {
  return {
    infohash: String(row.info_hash).toUpperCase(),
    name: String(row.name || ''),
    size: Number(row.size) || 0,
    files: Number(row.num_files) || 0,
    seeders: Number(row.seeders) || 0,
    leechers: Number(row.leechers) || 0,
    catId: Number(row.category) || 0,
    category: categoryName(row.category),
    adult: isAdult(row.category),
    source: 'index',
    added: Number(row.added) || 0,
    indexId: String(row.id || '')
  }
}

export const LISTS = {
  tv: 'data_top100_205.json',
  movies: 'data_top100_201.json',
  music: 'data_top100_100.json',
  all: 'data_top100_all.json',
  recent: 'data_top100_recent.json'
}

export async function fetchList(key = 'all') {
  const file = LISTS[key] || LISTS.all
  const data = await getJSON(`${BASE}/precompiled/${file}`)
  if (!Array.isArray(data)) return []
  return data.filter((r) => !isNoise(r)).map(mapRow)
}

/** Grab several lists so the first screen has film / series / music instead of one bucket. */
export async function fetchTop(_unused, limit = 400) {
  const keys = ['tv', 'movies', 'music', 'all']
  const seen = new Map()
  for (const key of keys) {
    try {
      const rows = await fetchList(key)
      for (const row of rows) if (!seen.has(row.infohash)) seen.set(row.infohash, row)
    } catch {
      // one list failing must not abort the others
    }
  }
  return [...seen.values()].slice(0, limit)
}

export async function search(q, cat = '0', limit = 100) {
  const url = `${BASE}/q.php?q=${encodeURIComponent(q)}&cat=${encodeURIComponent(cat)}`
  const data = await getJSON(url)
  if (!Array.isArray(data)) return []
  return data.filter((r) => !isNoise(r)).slice(0, limit).map(mapRow)
}

export async function detail(id) {
  const data = await getJSON(`${BASE}/t.php?id=${encodeURIComponent(id)}`)
  if (isNoise(data)) return null
  const files = Array.isArray(data.files) ? data.files : []
  return { ...mapRow(data), fileList: files.map((f) => ({ name: String(f.name || ''), size: Number(f.size) || 0 })) }
}

export const CATEGORIES = [
  { id: '0', label: '全部' },
  { id: '200', label: '视频' },
  { id: '100', label: '音频' },
  { id: '300', label: '软件' },
  { id: '400', label: '游戏' },
  { id: '601', label: '电子书' },
  { id: '500', label: '成人' }
]
