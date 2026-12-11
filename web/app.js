const $ = (sel) => document.querySelector(sel)
const $$ = (sel) => [...document.querySelectorAll(sel)]

const state = {
  view: 'market',
  tab: 'mine',
  q: '',
  sort: 'new',
  offset: 0,
  limit: 50,
  total: 0,
  rows: [],
  current: null,
  counts: {}
}

const TAB_LABEL = {
  mine: '我的共享',
  share: '他人共享',
  rss: 'RSS 种子',
  dht: 'DHT 种子',
  tracker: 'Tracker 种子'
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

function fmtTime(ts) {
  if (!ts) return '—'
  const d = new Date(Number(ts))
  const diff = Date.now() - d.getTime()
  if (diff < 60_000) return '刚刚'
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`
  return d.toLocaleDateString('zh-CN')
}

function toast(msg, ms = 2200) {
  const el = document.createElement('div')
  el.className = 'toast'
  el.textContent = msg
  document.body.appendChild(el)
  setTimeout(() => el.remove(), ms)
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined
  })
  const json = await res.json().catch(() => ({ ok: false, error: '响应不是 JSON' }))
  if (!json.ok) throw new Error(json.error || '请求失败')
  return json.data
}

/* ---------------- 列表 ---------------- */

async function loadList({ reset = false } = {}) {
  if (reset) {
    state.offset = 0
    state.rows = []
  }
  const list = $('#list')
  if (reset) list.innerHTML = '<div class="empty">加载中…</div>'

  try {
    let data
    if (state.view === 'archive') {
      data = await api(
        `/api/archive?q=${encodeURIComponent(state.q)}&limit=${state.limit}&offset=${state.offset}`
      )
    } else if (state.tab === 'mine') {
      data = await api('/api/shares')
      const rows = (data.rows || []).filter((r) => {
        const kw = state.q.trim().toLowerCase()
        return !kw || (r.name || '').toLowerCase().includes(kw) || r.infohash.includes(kw.toUpperCase())
      })
      data = { total: rows.length, rows }
    } else {
      data = await api(
        `/api/market?tab=${state.tab}&q=${encodeURIComponent(state.q)}&sort=${state.sort}&limit=${state.limit}&offset=${state.offset}`
      )
    }

    state.total = data.total || 0
    state.rows = reset ? data.rows || [] : state.rows.concat(data.rows || [])
    render()
  } catch (err) {
    list.innerHTML = `<div class="empty">加载失败：${escapeHtml(err.message)}</div>`
  }
}

function render() {
  const list = $('#list')
  if (!state.rows.length) {
    list.innerHTML = emptyHtml()
    $('#btn-more').hidden = true
    $('#total-text').textContent = '0 条'
    return
  }
  list.innerHTML = state.rows.map(itemHtml).join('')
  $('#btn-more').hidden = state.rows.length >= state.total
  $('#total-text').textContent = `显示 ${state.rows.length} / ${state.total} 条`
}

function emptyHtml() {
  if (state.view === 'archive') {
    return '<div class="empty"><strong>存档是空的</strong><br>在市场里点条目右侧「存档」即可收藏。</div>'
  }
  const hints = {
    mine: '<strong>还没有共享的种子</strong><br>把 .torrent 放进本机种子目录后点「扫描目录」，<br>或在设置里「从 Gopeed 导入」。',
    share: '<strong>他人共享还是空的</strong><br>点右上角「刷新」拉取公共索引，<br>或用「在线搜索」按关键词检索。',
    rss: '<strong>没有 RSS 种子</strong><br>在设置里添加订阅地址后会自动抓取。',
    dht: '<strong>DHT 暂无数据</strong><br>DHT 需要本机 UDP 出口可用；<br>若设置里显示「节点 0」，说明当前网络禁止 UDP。',
    tracker: '<strong>Tracker 暂无数据</strong><br>程序会自动对最近的种子做 scrape，<br>有活跃 swarm 的会出现在这里。'
  }
  return `<div class="empty">${hints[state.tab] || '暂无数据'}</div>`
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

function itemHtml(row) {
  const name = row.name || `（无名称）${row.infohash.slice(0, 12)}…`
  const src = row.source || (state.view === 'archive' ? 'archive' : state.tab)
  return `
    <div class="item" data-hash="${row.infohash}">
      <div class="item-name" title="${escapeHtml(row.name || row.infohash)}">${escapeHtml(name)}</div>
      <div class="item-meta">
        <span class="badge src-${src === 'index' ? 'index' : src}">${escapeHtml(TAB_LABEL[src] || src)}</span>
        <span>${fmtSize(row.size)}</span>
        <span class="badge seed">↑ ${Number(row.seeders) || 0}</span>
        <span class="badge leech">↓ ${Number(row.leechers) || 0}</span>
        ${row.archived ? '<span class="badge">已存档</span>' : ''}
        <span>${fmtTime(row.updatedAt || row.saved_at)}</span>
      </div>
      <div class="item-actions">
        <button class="btn" data-act="download" data-hash="${row.infohash}">下载</button>
        <button class="btn" data-act="archive" data-hash="${row.infohash}">存档</button>
      </div>
    </div>`
}

/* ---------------- 详情 ---------------- */

async function openDetail(hash) {
  try {
    const row = await api(`/api/torrent?infohash=${hash}`)
    state.current = row
    $('#d-title').textContent = row.name || row.infohash
    let tags = (row.tags || []).map((t) => `<span class="badge">${escapeHtml(TAB_LABEL[t] || t)}</span>`).join(' ')
    $('#d-body').innerHTML = `
      <dl class="kv">
        <dt>InfoHash</dt><dd class="mono">${row.infohash}</dd>
        <dt>大小</dt><dd>${fmtSize(row.size)}</dd>
        <dt>文件数</dt><dd>${row.files || '—'}</dd>
        <dt>做种/下载</dt><dd>↑ ${row.seeders || 0} · ↓ ${row.leechers || 0}</dd>
        <dt>分类</dt><dd>${escapeHtml(row.category || '—')}</dd>
        <dt>来源</dt><dd>${tags || '—'}</dd>
        <dt>更新时间</dt><dd>${fmtTime(row.updated_at)}</dd>
        <dt>磁力</dt><dd class="mono">${escapeHtml(row.magnet || '')}</dd>
      </dl>
      <p class="hint">点「下载到 Gopeed」会把磁力链提交给本地 Gopeed 接口。</p>`
    $('#drawer').hidden = false
    $('#drawer-mask').hidden = false
  } catch (err) {
    toast(err.message)
  }
}

function closeDetail() {
  $('#drawer').hidden = true
  $('#drawer-mask').hidden = true
  state.current = null
}

/* ---------------- 操作 ---------------- */

async function download(hash) {
  try {
    await api('/api/download', { method: 'POST', body: { infohash: hash } })
    toast('已提交到 Gopeed')
  } catch (err) {
    toast(`提交失败：${err.message}`, 3200)
  }
}

async function archive(hash) {
  try {
    await api('/api/archive', { method: 'POST', body: { infohash: hash } })
    toast('已加入存档')
    loadList({ reset: true })
  } catch (err) {
    toast(err.message)
  }
}

/* ---------------- 状态 ---------------- */

async function refreshState() {
  try {
    const data = await api('/api/state')
    state.counts = data.stats.tags || {}
    for (const key of ['mine', 'share', 'rss', 'dht', 'tracker']) {
      const el = $(`#c-${key}`)
      if (el) el.textContent = state.counts[key === 'share' ? 'index' : key] || 0
    }
    const gdot = $('#dot-gopeed')
    gdot.className = `dot ${data.gopeed.online ? 'ok' : 'bad'}`
    $('#gopeed-text').textContent = data.gopeed.online
      ? `Gopeed ${data.gopeed.info?.version || ''} 在线`
      : 'Gopeed 未连接'
    const dht = data.dht
    $('#dht-text').textContent = dht.running
      ? `DHT 节点 ${dht.nodes} · 已见 ${dht.infohashSeen}`
      : 'DHT 未启用'
    $('#torrent-dir').textContent = data.torrentDir
    $('#set-gopeed').value = data.gopeed.url
    if (!data.gopeed.online) $('#gopeed-hint').textContent = `连接失败：${data.gopeed.error}`
  } catch {}
}

/* ---------------- 设置 ---------------- */

async function loadSettings() {
  try {
    const feeds = await api('/api/feeds')
    $('#feed-list').innerHTML = feeds.length
      ? feeds
          .map(
            (f) =>
              `<li><span>${escapeHtml(f.title || f.url)}<br><span class="mono">${escapeHtml(f.url)}</span>${
                f.last_error ? `<br><span style="color:var(--danger)">${escapeHtml(f.last_error)}</span>` : ''
              }</span><button class="del" data-del-feed="${f.id}">删除</button></li>`
          )
          .join('')
      : '<li>还没有订阅</li>'
    const trackers = await api('/api/trackers')
    $('#tracker-list').innerHTML = trackers.length
      ? trackers
          .map(
            (t) =>
              `<li><span class="mono">${escapeHtml(t.url)}</span><button class="del" data-del-tracker="${escapeHtml(t.url)}">删除</button></li>`
          )
          .join('')
      : '<li>还没有 tracker</li>'
  } catch (err) {
    toast(err.message)
  }
}

/* ---------------- 事件 ---------------- */

function switchView(view) {
  state.view = view
  $$('.rail-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view))
  const isMarket = view === 'market'
  $$('.sub-item').forEach((b) => (b.hidden = !isMarket))
  $('#archive-title').hidden = isMarket
  $('#subnav').querySelector('.sub-title').textContent = isMarket ? '种子市场' : '种子存档'
  if (!isMarket) state.tab = 'archive'
  else state.tab = 'mine'
  $$('.sub-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab))
  loadList({ reset: true })
}

function switchTab(tab) {
  state.tab = tab
  state.view = 'market'
  $$('.sub-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab))
  loadList({ reset: true })
}

function bind() {
  $$('.rail-item[data-view]').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)))
  $$('.sub-item').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)))

  $('#search').addEventListener('input', (e) => {
    state.q = e.target.value
    clearTimeout(bind._t)
    bind._t = setTimeout(() => loadList({ reset: true }), 300)
  })
  $('#sort').addEventListener('change', (e) => {
    state.sort = e.target.value
    loadList({ reset: true })
  })
  $('#btn-more').addEventListener('click', () => {
    state.offset += state.limit
    loadList()
  })
  $('#btn-refresh').addEventListener('click', async () => {
    toast('正在刷新…')
    try {
      if (state.tab === 'rss') await api('/api/refresh', { method: 'POST', body: { what: 'rss' } })
      else if (state.tab === 'tracker') await api('/api/refresh', { method: 'POST', body: { what: 'tracker' } })
      else await api('/api/refresh', { method: 'POST', body: { what: 'index' } })
      await loadList({ reset: true })
      await refreshState()
      toast('已刷新')
    } catch (err) {
      toast(err.message)
    }
  })
  $('#btn-search-web').addEventListener('click', async () => {
    const q = state.q.trim()
    if (!q) return toast('先在搜索框输入关键词')
    toast('正在在线搜索…', 4000)
    try {
      await api('/api/refresh', { method: 'POST', body: { what: 'search', q } })
      if (state.tab === 'mine') switchTab('share')
      else await loadList({ reset: true })
      await refreshState()
    } catch (err) {
      toast(err.message)
    }
  })

  $('#list').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')
    if (act) {
      e.stopPropagation()
      const hash = act.dataset.hash
      if (act.dataset.act === 'download') download(hash)
      if (act.dataset.act === 'archive') archive(hash)
      return
    }
    const item = e.target.closest('.item')
    if (item) openDetail(item.dataset.hash)
  })

  $('#d-close').addEventListener('click', closeDetail)
  $('#drawer-mask').addEventListener('click', closeDetail)
  $('#d-download').addEventListener('click', () => state.current && download(state.current.infohash))
  $('#d-archive').addEventListener('click', () => state.current && archive(state.current.infohash))
  $('#d-copy').addEventListener('click', async () => {
    if (!state.current) return
    await navigator.clipboard.writeText(state.current.magnet)
    toast('磁力已复制')
  })

  $('#btn-settings').addEventListener('click', async () => {
    $('#settings-mask').hidden = false
    await loadSettings()
  })
  $('#s-close').addEventListener('click', () => ($('#settings-mask').hidden = true))
  $('#settings-mask').addEventListener('click', (e) => {
    if (e.target.id === 'settings-mask') $('#settings-mask').hidden = true
  })

  $('#set-gopeed-save').addEventListener('click', async () => {
    try {
      await api('/api/settings', { method: 'POST', body: { key: 'gopeed.baseUrl', value: $('#set-gopeed').value } })
      await refreshState()
      toast('已保存')
    } catch (err) {
      toast(err.message)
    }
  })

  $('#set-feed-add').addEventListener('click', async () => {
    const url = $('#set-feed').value.trim()
    if (!url) return
    try {
      const res = await api('/api/feeds', { method: 'POST', body: { url } })
      $('#set-feed').value = ''
      toast(`已添加，抓取到 ${res.added} 条`)
      await loadSettings()
      await refreshState()
    } catch (err) {
      toast(err.message)
    }
  })

  $('#set-tracker-add').addEventListener('click', async () => {
    const url = $('#set-tracker').value.trim()
    if (!url) return
    try {
      await api('/api/trackers', { method: 'POST', body: { url } })
      $('#set-tracker').value = ''
      await loadSettings()
    } catch (err) {
      toast(err.message)
    }
  })

  $('#set-tracker-check').addEventListener('click', async () => {
    toast('正在检测…', 4000)
    try {
      const rows = await api('/api/trackers', { method: 'POST', body: { checkAll: true } })
      toast(`可用 ${rows.filter((r) => r.ok).length} / ${rows.length}`)
      await loadSettings()
    } catch (err) {
      toast(err.message)
    }
  })

  $('#feed-list').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-feed]')
    if (!del) return
    await api(`/api/feeds?id=${del.dataset.delFeed}`, { method: 'DELETE' })
    await loadSettings()
  })

  $('#tracker-list').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-tracker]')
    if (!del) return
    await api(`/api/trackers?url=${encodeURIComponent(del.dataset.delTracker)}`, { method: 'DELETE' })
    await loadSettings()
  })

  $('#dht-start').addEventListener('click', async () => {
    await api('/api/dht', { method: 'POST', body: { action: 'start' } })
    toast('DHT 已启动（首次引导约 15 秒）')
    await refreshState()
  })
  $('#dht-stop').addEventListener('click', async () => {
    await api('/api/dht', { method: 'POST', body: { action: 'stop' } })
    toast('DHT 已停止')
    await refreshState()
  })

  $('#scan-dir').addEventListener('click', async () => {
    try {
      const res = await api('/api/shares', { method: 'POST', body: { scan: true } })
      toast(`扫描 ${res.scanned} 个，导入 ${res.added} 个`)
      await refreshState()
      loadList({ reset: true })
    } catch (err) {
      toast(err.message)
    }
  })

  $('#import-gopeed').addEventListener('click', async () => {
    try {
      const res = await api('/api/shares', { method: 'POST', body: { fromGopeed: true } })
      if (res.error) throw new Error(res.error)
      toast(`从 Gopeed 导入 ${res.imported} 个任务`)
      await refreshState()
      loadList({ reset: true })
    } catch (err) {
      toast(err.message)
    }
  })
}

/* ---------------- 启动 ---------------- */

bind()
const initial = (location.hash || '').replace('#', '')
if (['mine', 'share', 'rss', 'dht', 'tracker'].includes(initial)) {
  switchTab(initial)
} else if (initial === 'archive') {
  switchView('archive')
} else {
  switchView('market')
}
window.addEventListener('hashchange', () => {
  const h = (location.hash || '').replace('#', '')
  if (['mine', 'share', 'rss', 'dht', 'tracker'].includes(h)) switchTab(h)
  else if (h === 'archive') switchView('archive')
  else if (h.startsWith('t/')) openDetail(h.slice(2).toUpperCase())
})
const deepDetail = (location.hash || '').replace('#', '')
if (deepDetail.startsWith('t/')) setTimeout(() => openDetail(deepDetail.slice(2).toUpperCase()), 400)
refreshState()
setInterval(refreshState, 15000)
setInterval(() => {
  if (state.view === 'market' && ['share', 'dht', 'tracker'].includes(state.tab)) loadList({ reset: true })
}, 45000)
