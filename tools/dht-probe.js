// DHT connectivity / yield probe.
// Usage: node tools/dht-probe.js [seconds]
import DHT from 'bittorrent-dht'

const seconds = Number(process.argv[2] || 45)
const dht = new DHT({ concurrency: 16 })
const hashes = new Set()
const peerSet = new Set()

let announces = 0
dht.on('announce', (peer, infoHash) => {
  announces++
  hashes.add(infoHash.toString('hex'))
})

let peerEvents = 0
dht.on('peer', (peer, infoHash) => {
  peerEvents++
  hashes.add(infoHash.toString('hex'))
  if (peerSet.size < 5000) peerSet.add(`${peer.host}:${peer.port}`)
})

dht.on('warning', () => {})
dht.on('error', (e) => console.log('ERROR', e.message))

const start = Date.now()
dht.listen(0, () => {
  console.log('dht listening on', dht.address())
})

const origEmit = dht.emit.bind(dht)
dht.emit = function (name, ...args) {
  if (name === 'ready') console.log('dht ready, nodes =', dht.nodes.toArray().length)
  if (name === 'listening') console.log('listening', dht.address())
  return origEmit(name, ...args)
}

const tick = setInterval(() => {
  console.log(
    `t=${Math.round((Date.now() - start) / 1000)}s infohash=${hashes.size} peers=${peerSet.size} announce=${announces} peerEvt=${peerEvents} nodes=${dht.nodes ? dht.nodes.toArray().length : '?'}`
  )
}, 5000)

setTimeout(() => {
  clearInterval(tick)
  console.log('--- RESULT ---')
  console.log('unique infohash:', hashes.size)
  console.log('unique peers:', peerSet.size)
  console.log('sample:', [...hashes].slice(0, 5))
  process.exit(0)
}, seconds * 1000)
