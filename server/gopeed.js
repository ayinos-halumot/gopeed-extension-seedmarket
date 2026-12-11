/** Thin client for the Gopeed local REST API. */
import { kvGet, normalizeHash } from './db.js'

export function baseUrl() {
  return (kvGet('gopeed.baseUrl', 'http://127.0.0.1:9999') || '').replace(/\/+$/, '')
}

async function call(pathname, { method = 'GET', body, timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${baseUrl()}${pathname}`, {
      method,
      signal: ctrl.signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    })
    const text = await res.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      throw new Error(`Gopeed 返回了非 JSON 内容 (HTTP ${res.status})`)
    }
    if (json.code !== 0) throw new Error(json.msg || `Gopeed 错误码 ${json.code}`)
    return json.data
  } finally {
    clearTimeout(timer)
  }
}

export async function info() {
  return call('/api/v1/info')
}

export async function createTask(url, name = '') {
  const req = { url }
  const opts = name ? { name } : undefined
  return call('/api/v1/tasks', { method: 'POST', body: opts ? { req, opts } : { req } })
}

export async function listTasks() {
  const data = await call('/api/v1/tasks')
  return Array.isArray(data) ? data : []
}

/** BT tasks of Gopeed, mapped to infohash for "我的共享". */
export async function listBtTasks() {
  const tasks = await listTasks()
  const out = []
  for (const task of tasks) {
    if (task.protocol !== 'bt') continue
    const hash =
      normalizeHash(task?.meta?.res?.hash || '') ||
      normalizeHash((task?.meta?.req?.url || '').replace(/^magnet:\?.*xt=urn:btih:/i, '').slice(0, 40))
    if (!hash) continue
    out.push({
      infohash: hash,
      name: task.name || '',
      size: Number(task.size) || 0,
      status: task.status,
      progress: task.progress?.downloaded || 0,
      uploading: !!task.uploading
    })
  }
  return out
}
