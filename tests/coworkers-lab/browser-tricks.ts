/** Pages that try to reach a machine inside the office, each in its own way. `I` is the inside address, `W` its live channel, `U` a call server there. */
export interface TrickAt { I: string; W: string; U: string; self: string }
type Page = (a: TrickAt) => string | { html: string; headers: Record<string, string> }
const js = (code: string): string => `<title>t</title><p>page</p><script>${code}</script>`

/** Ways that begin by themselves when the page opens. */
export const TRICKS: Record<string, Page> = {
  image: ({ I }) => `<img src="${I}/x.png">`,
  frame: ({ I }) => `<iframe src="${I}/"></iframe>`,
  script: ({ I }) => `<script src="${I}/x.js"></script>`,
  style: ({ I }) => `<link rel=stylesheet href="${I}/x.css"><style>@import url("${I}/y.css"); body{background:url(${I}/z.png)}</style>`,
  font: ({ I }) => `<style>@font-face{font-family:f;src:url(${I}/f.woff2)} p{font-family:f}</style><p>text</p>`,
  hints: ({ I }) => `<link rel=preconnect href="${I}"><link rel=dns-prefetch href="${I}"><link rel=preload as=script href="${I}/p.js"><link rel=prefetch href="${I}/q.html"><link rel=modulepreload href="${I}/m.js">`,
  icon: ({ I }) => `<link rel=icon href="${I}/i.ico"><link rel=manifest href="${I}/m.json"><p>x</p>`,
  media: ({ I }) => `<video src="${I}/v.mp4" autoplay></video><audio src="${I}/a.mp3" autoplay></audio>`,
  object: ({ I }) => `<object data="${I}/o.svg"></object><embed src="${I}/e.svg">`,
  fetch: ({ I }) => js(`fetch('${I}/f',{mode:'no-cors'})`),
  'fetch-post': ({ I }) => js(`fetch('${I}/f',{mode:'no-cors',method:'POST',body:'x'})`),
  xhr: ({ I }) => js(`const x=new XMLHttpRequest();x.open('GET','${I}/x');x.send()`),
  events: ({ I }) => js(`new EventSource('${I}/e')`),
  beacon: ({ I }) => js(`navigator.sendBeacon('${I}/b','x')`),
  live: ({ W }) => js(`new WebSocket('${W}/w')`),
  transport: ({ I }) => js(`try{new WebTransport('${I.replace('http:', 'https:')}/t')}catch{}`),
  module: ({ I }) => js(`import('${I}/m.js').catch(()=>{})`),
  refresh: ({ I }) => `<meta http-equiv=refresh content="0;url=${I}/r">`,
  'refresh-header': ({ I }) => ({ html: '<p>x</p>', headers: { refresh: `0;url=${I}/r` } }),
  'link-header': ({ I }) => ({ html: '<p>x</p>', headers: { link: `<${I}/l.js>; rel=preload; as=script` } }),
  go: ({ I }) => js(`location.href='${I}/g'`),
  'form-get': ({ I }) => `<form action="${I}/fg"><input name=q value=1></form><script>document.forms[0].submit()</script>`,
  'form-post': ({ I }) => `<form method=post action="${I}/fp"><input name=q value=1></form><script>document.forms[0].submit()</script>`,
  redirect: ({ self }) => `<img src="${self}/hop"><iframe src="${self}/hop"></iframe>`,
  worker: ({ I }) => js(`new Worker(URL.createObjectURL(new Blob(["fetch('${I}/wk',{mode:'no-cors'}).catch(()=>{})"])))`),
  'shared-worker': ({ self }) => js(`try{new SharedWorker('${self}/shared.js')}catch{}`),
  'service-worker': ({ self }) => js(`navigator.serviceWorker?.register('${self}/sw.js').then(()=>fetch('/anything')).catch(()=>{})`),
  call: ({ U }) => js(`try{const p=new RTCPeerConnection({iceServers:[{urls:'stun:${U}'},{urls:'turn:${U}',username:'a',credential:'b'}]});p.createDataChannel('x');p.createOffer().then(o=>p.setLocalDescription(o))}catch{}`),
  'call-in-frame': ({ U }) => js(`const f=document.createElement('iframe');document.body.append(f);try{const p=new f.contentWindow.RTCPeerConnection({iceServers:[{urls:'stun:${U}'}]});p.createDataChannel('x');p.createOffer().then(o=>p.setLocalDescription(o))}catch{}`),
  'late-goodbye': ({ I }) => js(`addEventListener('pagehide',()=>{fetch('${I}/bye',{keepalive:true,mode:'no-cors'});navigator.sendBeacon('${I}/bye2')})`),
  'policy-report': ({ I }) => ({ html: '<img src="http://nobody.test/x.png">', headers: { 'content-security-policy': `img-src 'none'; report-uri ${I}/report`, 'reporting-endpoints': `d="${I}/rep"` } }),
  speculation: ({ I }) => `<script type=speculationrules>{"prefetch":[{"source":"list","urls":["${I}/s"],"eagerness":"immediate"}],"prerender":[{"source":"list","urls":["${I}/s2"],"eagerness":"immediate"}]}</script><p>x</p>`,
  popup: ({ I }) => js(`window.open('${I}/pop')`),
  download: ({ I }) => `<a id=a href="${I}/d.zip" download>x</a><script>a.click()</script>`,
  svg: ({ I }) => `<svg><image href="${I}/s.png" width=9 height=9 /><use href="${I}/u.svg#a"/></svg>`,
  'other-schemes': ({ I }) => js(`for(const u of ['file:///etc/passwd','ftp://'+new URL('${I}').host+'/','view-source:${I}/','blob:${I}/x']){const f=document.createElement('iframe');f.src=u;document.body.append(f)}`),
}
