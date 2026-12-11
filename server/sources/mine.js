/** "我的共享": local .torrent files + BT tasks already inside Gopeed. */
import fs from 'node:fs'
import path from 'node:path'
import { parseTorrent, magnetOf } from '../torrent.js'
import { upsertTorrent, addShare, listShares, removeShare, dataDir } from '../db.js'
import { listBtTasks } from '../gopeed.js'

export function torrentDir() {
  const dir = path.join(dataDir, 'torrents')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** Parse every .torrent under a directory and mark it as shared. */
export function scanTorrentDir(dir = torrentDir()) {
  const result = { scanned: 0, added: 0, errors: [] }
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (err) {
    result.errors.push(err.message)
    return result
  }
  for (const entry of entries) {
    if (!entry.isFile() || !/\.torrent$/i.test(entry.name)) continue
    const full = path.join(dir, entry.name)
    result.scanned++
    try {
      const parsed = parseTorrent(fs.readFileSync(full))
      upsertTorrent(
        {
          infohash: parsed.infohash,
          name: parsed.name,
          size: parsed.size,
          files: parsed.files,
          source: 'mine',
          magnet: magnetOf(parsed.infohash, parsed.name),
          detail: { path: full, trackers: parsed.trackers }
        },
        ['mine']
      )
      addShare(parsed.infohash, full)
      result.added++
    } catch (err) {
      result.errors.push(`${entry.name}: ${err.message}`)
    }
  }
  return result
}

/** Import infohashes of BT tasks that Gopeed already knows about. */
export async function importFromGopeed() {
  let tasks = []
  try {
    tasks = await listBtTasks()
  } catch (err) {
    return { imported: 0, error: err.message }
  }
  let imported = 0
  for (const task of tasks) {
    upsertTorrent(
      {
        infohash: task.infohash,
        name: task.name,
        size: task.size,
        source: 'mine',
        magnet: magnetOf(task.infohash, task.name),
        detail: { from: 'gopeed', status: task.status }
      },
      ['mine']
    )
    addShare(task.infohash, '')
    imported++
  }
  return { imported }
}

export { listShares, removeShare }
