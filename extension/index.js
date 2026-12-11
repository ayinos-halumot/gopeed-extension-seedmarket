/**
 * 种子市场 · Gopeed 扩展
 *
 * Gopeed 的扩展机制没有 UI 注册点（manifest 里没有页面/侧边栏字段），
 * 所以本扩展负责“把指令转给本地种子市场服务”，界面由该服务在浏览器中呈现。
 *
 * 支持的入口：
 *   seedmarket://open            打开种子市场界面
 *   seedmarket://search/<关键词>  在线搜索并打开界面
 *   seedmarket://t/<infohash>    把该种子直接提交给 Gopeed 下载
 */
const DEFAULT_SERVER = 'http://127.0.0.1:7788'

function serverUrl() {
  const raw = (gopeed.settings && gopeed.settings.server) || DEFAULT_SERVER
  return String(raw).replace(/\/+$/, '')
}

async function callServer(path, body) {
  const res = await fetch(serverUrl() + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch (_) {
    /* keep null */
  }
  if (!json || json.ok !== true) {
    throw new Error((json && json.error) || `本地服务返回异常 (HTTP ${res.status})`)
  }
  return json.data
}

/** A tiny placeholder resource so Gopeed finishes the task instead of showing a resolve error. */
function placeholder(label) {
  return {
    name: '种子市场',
    files: [
      {
        name: `种子市场-${label}.txt`,
        req: { url: serverUrl() + '/api/entry?label=' + encodeURIComponent(label) }
      }
    ]
  }
}

gopeed.events.onResolve(async (ctx) => {
  const raw = String((ctx.req && ctx.req.url) || '')
  const match = raw.match(/^seedmarket:\/\/([^/?#]*)\/?(.*)$/i)
  if (!match) return

  const action = (match[1] || '').toLowerCase()
  const arg = decodeURIComponent((match[2] || '').replace(/[?#].*$/, ''))

  try {
    if (action === 'open' || action === '') {
      await callServer('/api/open')
      ctx.res = placeholder('已打开')
      return
    }

    if (action === 'search') {
      if (arg) await callServer('/api/refresh', { what: 'search', q: arg })
      await callServer('/api/open')
      ctx.res = placeholder('已打开')
      return
    }

    if (action === 't' || action === 'torrent') {
      const hash = arg.toUpperCase()
      if (!/^[0-9A-F]{40}$/.test(hash)) {
        throw new Error('infohash 需要 40 位十六进制')
      }
      await callServer('/api/download', { infohash: hash })
      ctx.res = placeholder('已提交')
      return
    }

    throw new Error(`未知指令：${action}`)
  } catch (err) {
    const message = String((err && err.message) || err)
    if (message.indexOf('fetch') >= 0 || message.indexOf('Failed') >= 0) {
      throw new Error(`连不上种子市场服务 ${serverUrl()}，请先运行 start.bat 启动它`)
    }
    throw err
  }
})

gopeed.events.onDone((ctx) => {
  gopeed.logger.debug('任务完成：' + (ctx.task && ctx.task.name))
})
