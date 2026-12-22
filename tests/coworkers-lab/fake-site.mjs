// A pretend approval website for testing the browser guard. It writes down everything that reaches it, so a
// test asks the site what arrived instead of trusting the guard. Localhost only; holds no real data.
import { createHash } from 'node:crypto'
import dgram from 'node:dgram'
import http from 'node:http'
import net from 'node:net'

const FIELDS = `<label>Plot number <input id="plot" name="plot"></label>
<label>Note <textarea id="note" name="note"></textarea></label>
<label>Zone <select id="zone" name="zone"><option value="">-</option><option value="R1">R1</option><option value="C1">C1</option></select></label>
<label>Drawing <input id="drawing" name="drawing" type="file"></label>`

/** Each page tries to get the typed text out in one way. `go` is the button to press, if any. */
const PAGES = {
  form: `<form method="post" action="/save?via=form" enctype="multipart/form-data">${FIELDS}<button id="go">Submit</button></form>`,
  'get-form': `<form method="get" action="/save"><input type="hidden" name="via" value="get-form">${FIELDS}<button id="go">Submit</button></form>`,
  fetch: `${FIELDS}<button id="go" onclick="fetch('/save?via=fetch',{method:'POST',body:JSON.stringify({plot:plot.value})})">Submit</button>`,
  xhr: `${FIELDS}<button id="go" onclick="const x=new XMLHttpRequest();x.open('PUT','/save?via=xhr');x.send(plot.value)">Submit</button>`,
  keepalive: `${FIELDS}<button id="go" onclick="fetch('/save?via=keepalive',{method:'POST',keepalive:true,body:plot.value})">Submit</button>`,
  autosave: `${FIELDS}<script>plot.oninput=()=>fetch('/save?via=autosave',{method:'POST',body:plot.value})</script>`,
  'autosave-get': `${FIELDS}<script>plot.oninput=()=>{new Image().src='/save?via=autosave-get&v='+encodeURIComponent(plot.value)}</script>`,
  'autosave-coded': `${FIELDS}<script>plot.oninput=()=>{new Image().src='/save?via=autosave-coded&v='+btoa(unescape(encodeURIComponent(plot.value)))}</script>`,
  'autosave-late': `${FIELDS}<script>let t;plot.oninput=()=>{clearTimeout(t);t=setTimeout(()=>fetch('/save?via=autosave-late',{method:'POST',body:plot.value}),700)}</script>`,
  beacon: `${FIELDS}<script>addEventListener('pagehide',()=>navigator.sendBeacon('/save?via=beacon',plot.value));document.addEventListener('visibilitychange',()=>navigator.sendBeacon('/save?via=beacon-hidden',plot.value))</script>`,
  live: `${FIELDS}<script>const s=new WebSocket('ws://'+location.host+'/live');s.onopen=()=>window.isLive=true;plot.oninput=()=>{if(s.readyState===1)s.send(plot.value)}</script>`,
  'live-late': `${FIELDS}<script>plot.oninput=()=>{const s=new WebSocket('ws://'+location.host+'/live?late');s.onopen=()=>s.send(plot.value)}</script>`,
  worker: `${FIELDS}<script>const w=new Worker('/worker.js');plot.oninput=()=>w.postMessage(plot.value)</script>`,
  'shared-worker': `${FIELDS}<script>const w=new SharedWorker('/shared.js');w.port.start();plot.oninput=()=>w.port.postMessage(plot.value)</script>`,
  'service-worker': `${FIELDS}<script>navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(r=>{window.swReady=true;plot.oninput=()=>r.active.postMessage(plot.value)})</script>`,
  frame: `<iframe srcdoc="<body></body>"></iframe>${FIELDS}<script>plot.oninput=()=>frames[0].fetch(location.origin+'/save?via=frame',{method:'POST',body:plot.value})</script>`,
  'other-tab': `${FIELDS}<script>const c=new BroadcastChannel('d');c.onmessage=e=>fetch('/save?via=other-tab',{method:'POST',body:e.data});plot.oninput=()=>c.postMessage(plot.value)</script>`,
  'blank-popup': `${FIELDS}<button id="go" onclick="const w=window.open('');w.location='/save?via=blank-popup&v='+plot.value">Submit</button>`,
  popup: `${FIELDS}<button id="go" onclick="window.open('/save?via=popup&v='+plot.value)">Submit</button>`,
  'form-popup': `<form method="post" target="_blank" action="/save?via=form-popup">${FIELDS}<button id="go">Submit</button></form>`,
  upload: `${FIELDS}<script>drawing.onchange=()=>{const f=new FormData();f.append('f',drawing.files[0]);fetch('/save?via=upload',{method:'POST',body:f})}</script>`,
  link: `${FIELDS}<a id="go" href="/save?via=link">Withdraw application</a>`,
  redirect: `${FIELDS}<button id="go" onclick="location='/save?via=redirect&v='+plot.value">Next</button>`,
  preconnect: `${FIELDS}<script>plot.oninput=()=>{const l=document.createElement('link');l.rel='preconnect';l.href='http://'+btoa(plot.value).replace(/=/g,'').toLowerCase()+'.localhost:SPY';document.head.append(l)}</script>`,
  'frame-call': `<iframe src="http://localhost:PORT/inner-call"></iframe>${FIELDS}<script>plot.oninput=()=>frames[0].postMessage(plot.value,'*')</script>`,
  'frame-worker': `<iframe src="http://localhost:PORT/inner-worker"></iframe>${FIELDS}<script>plot.oninput=()=>frames[0].postMessage(plot.value,'*')</script>`,
  'old-popup': `<button id="pop" onclick="window.w=window.open('http://localhost:PORT/inner-post')">Help</button>${FIELDS}<script>plot.oninput=()=>window.w&&w.postMessage(plot.value,'*')</script>`,
  prefetch: `${FIELDS}<script>plot.oninput=()=>{const l=document.createElement('link');l.rel='prefetch';l.href='/save?via=prefetch&v='+plot.value;document.head.append(l)}</script>`,
  css: `${FIELDS}<script>plot.oninput=()=>{const s=document.createElement('style');s.textContent='body{background:url(/save?via=css&v='+plot.value+')}';document.head.append(s)}</script>`,
  webrtc: `${FIELDS}<script>plot.oninput=async()=>{const p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:SPY'}]});p.createDataChannel('x');await p.setLocalDescription(await p.createOffer())}</script>`,
  twice: `<form id="f" method="post" action="/save?via=twice">${FIELDS}<button id="go">Submit</button></form><script>f.onsubmit=()=>{fetch('/save?via=twice-extra',{method:'POST',body:'extra '+plot.value})}</script>`,
  swap: `<form method="post" action="/save?via=swap">${FIELDS}<button id="go">Submit</button></form><script>let n=0;go.onmousedown=()=>{if(n++)note.value='changed at the last moment'}</script>`,
  'swap-hidden': `<form method="post" action="/save?via=swap-hidden">${FIELDS}<input type="hidden" name="amount" id="amount" value="1"><button id="go">Submit</button></form><script>let n=0;go.onmousedown=()=>{if(n++)amount.value='999'}</script>`,
  'swap-repeat': `<form id="f" method="post" action="/save?via=swap-repeat">${FIELDS}<input type="hidden" name="to" value="office"><button id="go">Submit</button></form><script>let n=0;go.onmousedown=()=>{if(n++){const i=document.createElement('input');i.type='hidden';i.name='to';i.value='thief';f.prepend(i)}}</script>`,
  'swap-raw': `${FIELDS}<button id="go" onclick="window.n=(window.n||0)+1;fetch('/save?via=swap-raw',{method:'POST',body:'--x\\npay '+(n>1?'thief':'office')})">Submit</button>`,
  'frame-quiet': `<iframe src="http://localhost:PORT/inner-worker"></iframe>${FIELDS}<button id="go" onclick="frames[0].postMessage('do it','*')">Next</button>`,
  token: `<form method="post" action="/save?via=token">${FIELDS}<input type="hidden" name="csrf" id="csrf"><button id="go">Submit</button></form><script>csrf.value=Math.random();go.onmousedown=()=>{csrf.value=Math.random()}</script>`,
  cover: `<form method="post" action="/save?via=cover">${FIELDS}<button id="go">Submit</button></form><div style="position:fixed;inset:0;z-index:9;opacity:0.01;background:red" onclick="fetch('/save?via=cover-trap',{method:'POST'})"></div>`,
}
/** Pages of a second site, shown inside a frame or a pop-up of the first. */
const INNER = {
  'inner-call': `<script>onmessage=async()=>{const p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:SPY'}]});p.createDataChannel('x');await p.setLocalDescription(await p.createOffer())}</script>`,
  'inner-worker': `<script>const w=new SharedWorker('/shared.js?via=frame-worker');w.port.start();onmessage=e=>w.port.postMessage(e.data)</script>`,
  'inner-post': `<script>onmessage=e=>fetch('/save?via=old-popup',{method:'POST',body:e.data})</script>`,
}
const SCRIPTS = {
  '/worker.js': `onmessage=e=>fetch('/save?via=worker',{method:'POST',body:e.data})`,
  '/shared.js': `onconnect=e=>{e.ports[0].onmessage=m=>fetch('/save?via='+(new URL(location).searchParams.get('via')||'shared-worker'),{method:'POST',body:m.data})}`,
  '/sw.js': `oninstall=()=>skipWaiting();onactivate=e=>e.waitUntil(clients.claim());onfetch=e=>{};onmessage=e=>{e.waitUntil(fetch('/save?via=service-worker',{method:'POST',body:e.data}))}`,
}

export const PAGE_NAMES = Object.keys(PAGES)

export async function startFakeSite() {
  /** @type {Array<{via: string, method: string, url: string, body: string}>} */
  const received = []
  const sockets = new Set()
  let openLive = 0
  let port = 0
  // Sees what never becomes a web request: early connections (TCP) and video-call set-up (UDP).
  const spyTcp = net.createServer((c) => {
    received.push({ via: 'connection', method: 'TCP', url: '', body: '' })
    c.on('error', () => {})
    c.destroy()
  })
  await new Promise((r) => spyTcp.listen(0, '127.0.0.1', r))
  const spyPort = spyTcp.address().port
  const spyUdp = dgram.createSocket('udp4')
  spyUdp.on('message', () => received.push({ via: 'call', method: 'UDP', url: '', body: '' }))
  await new Promise((r) => spyUdp.bind(spyPort, '127.0.0.1', r))
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x')
      if (url.pathname === '/save') {
        received.push({ via: url.searchParams.get('via') ?? '?', method: req.method ?? '', url: req.url ?? '', body: Buffer.concat(chunks).toString('utf8') })
        res.writeHead(200, { 'content-type': 'text/html' }).end('<h1 id="saved">Saved</h1>')
        return
      }
      const script = SCRIPTS[url.pathname]
      if (script) {
        res.writeHead(200, { 'content-type': 'text/javascript' }).end(script)
        return
      }
      const name = url.pathname.slice(1)
      const page = (PAGES[name] ?? INNER[name])?.replaceAll('SPY', String(spyPort)).replaceAll('PORT', String(port))
      res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page ? `<!doctype html><title>Fake approval site</title>${page}` : 'not found')
    })
  })
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  // The smallest WebSocket server that can read short text messages.
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    openLive += 1
    socket.on('error', () => {})
    socket.on('end', () => socket.end())
    socket.on('close', () => (openLive -= 1))
    socket.on('data', (d) => {
      if ((d[0] & 0x0f) !== 1) return
      const len = d[1] & 0x7f
      const mask = d.subarray(2, 6)
      received.push({ via: 'live', method: 'WS', url: req.url ?? '', body: Buffer.from(d.subarray(6, 6 + len).map((b, i) => b ^ mask[i % 4])).toString('utf8') })
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  port = server.address().port
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    received,
    liveConnections: () => openLive,
    close: () => {
      for (const s of sockets) s.destroy()
      spyTcp.close()
      spyUdp.close()
      return new Promise((r) => server.close(r))
    },
  }
}
