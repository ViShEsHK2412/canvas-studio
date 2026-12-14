// One deliberately heavy landing page (planning 15, the user's case: "a heavy complex landing page with
// lots of animations must work properly"). Offline, no assets: everything is CSS, canvas and JS.
// Used by scripts/bench-scale.mjs --heavy. 1440 wide, about 7,000 px tall.

const range = (n) => Array.from({ length: n }, (_, i) => i)

export function heavyLanding() {
  const letters = [...'Build things people love']
    .map((c, i) => `<span style="--i:${i}">${c === ' ' ? '&nbsp;' : c}</span>`)
    .join('')
  const logos = range(30)
    .map((i) => `<li class="logo">Brand ${String.fromCharCode(65 + (i % 26))}${i}</li>`)
    .join('')
  const cards = range(24)
    .map(
      (i) => `<article class="card" style="--i:${i}">
        <div class="icon"></div><h3>Feature ${i + 1}</h3>
        <p>Ships in minutes, scales to millions, and keeps your team in flow.</p></article>`,
    )
    .join('')
  const stats = range(4)
    .map(
      (i) =>
        `<div class="stat"><b class="num" data-to="${[98, 1284, 42, 7][i]}">0</b><span>metric ${i + 1}</span></div>`,
    )
    .join('')
  const reveal = range(40)
    .map((i) => `<div class="tile" style="--i:${i}"></div>`)
    .join('')
  const quotes = range(6)
    .map(
      (i) =>
        `<blockquote class="quote${i === 0 ? ' on' : ''}">“Quote number ${i + 1}: it changed how we work.”</blockquote>`,
    )
    .join('')
  const plans = range(3)
    .map(
      (i) =>
        `<div class="plan${i === 1 ? ' pop' : ''}"><h3>${['Starter', 'Pro', 'Team'][i]}</h3><p class="price">$${[0, 24, 64][i]}</p><button>Choose</button></div>`,
    )
    .join('')

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Heavy landing</title>
<link rel="stylesheet" href="styles.css"></head><body>
<nav class="nav"><b>Nimbus</b><a>Product</a><a>Pricing</a><a>Docs</a><button>Sign up</button></nav>
<header class="hero"><canvas id="field"></canvas>
  <div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div>
  <h1 class="title">${letters}</h1><p class="lede">The platform for teams who move fast.</p>
  <div class="ctas"><button class="primary">Start free</button><button>Book a demo</button></div></header>
<section class="marquee"><ul>${logos}${logos}</ul></section>
<section class="grid">${cards}</section>
<section class="stats">${stats}</section>
<section class="reveal">${reveal}</section>
<section class="quotes">${quotes}</section>
<section class="pricing">${plans}</section>
<section class="cta"><div class="ring"><h2>Ready when you are</h2><button class="primary">Get started</button></div></section>
<footer class="foot">${range(4)
    .map(
      (i) =>
        `<div><h4>Column ${i + 1}</h4>${range(5)
          .map((j) => `<a>Link ${j + 1}</a>`)
          .join('')}</div>`,
    )
    .join('')}</footer>
<script src="script.js"></script></body></html>`

  const css = `:root{--bg:oklch(0.16 0.02 270);--fg:oklch(0.96 0 0);--mute:oklch(0.72 0.02 270);--acc:oklch(0.68 0.2 290)}
*{box-sizing:border-box;margin:0}
body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;overflow-x:hidden}
button{font:inherit;padding:10px 18px;border-radius:999px;border:1px solid oklch(1 0 0/.2);background:oklch(1 0 0/.06);color:inherit;transition:transform .15s ease-out,background-color .15s}
button:hover{transform:translateY(-2px);background:oklch(1 0 0/.12)}
.primary{background:var(--acc);border-color:transparent}
.nav{position:sticky;top:0;z-index:10;display:flex;gap:24px;align-items:center;padding:16px 48px;backdrop-filter:blur(16px) saturate(1.4);background:oklch(0.16 0.02 270/.6)}
.nav button{margin-left:auto}
.hero{position:relative;height:900px;display:grid;place-content:center;text-align:center;overflow:hidden}
#field{position:absolute;inset:0;width:100%;height:100%}
.blob{position:absolute;width:520px;height:520px;border-radius:50%;filter:blur(80px);opacity:.55;animation:drift 12s ease-in-out infinite alternate}
.b1{background:oklch(0.6 0.25 290);left:-80px;top:80px}.b2{background:oklch(0.65 0.2 200);right:-60px;top:240px;animation-delay:-4s}.b3{background:oklch(0.7 0.2 340);left:40%;bottom:-200px;animation-delay:-8s}
@keyframes drift{to{transform:translate(160px,-120px) scale(1.25) rotate(40deg)}}
.title{position:relative;font-size:88px;line-height:1;letter-spacing:-.03em}
.title span{display:inline-block;animation:rise 3s cubic-bezier(.2,0,0,1) infinite;animation-delay:calc(var(--i)*60ms)}
@keyframes rise{0%,60%,100%{transform:none}30%{transform:translateY(-14px) rotate(-4deg)}}
.lede{position:relative;color:var(--mute);font-size:22px;margin-top:16px}
.ctas{position:relative;display:flex;gap:12px;justify-content:center;margin-top:32px}
.marquee{overflow:hidden;padding:32px 0;mask-image:linear-gradient(90deg,transparent,#000 10%,#000 90%,transparent)}
.marquee ul{display:flex;gap:48px;width:max-content;list-style:none;padding:0;animation:scroll 30s linear infinite}
.logo{color:var(--mute);font-weight:700;font-size:20px;white-space:nowrap}
@keyframes scroll{to{transform:translateX(-50%)}}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:24px;padding:96px 48px}
.card{padding:24px;border-radius:20px;background:linear-gradient(160deg,oklch(1 0 0/.08),oklch(1 0 0/.02));box-shadow:0 0 0 1px oklch(1 0 0/.08),0 20px 40px -20px oklch(0 0 0/.6);animation:float 6s ease-in-out infinite;animation-delay:calc(var(--i)*-250ms);backdrop-filter:blur(8px)}
.card .icon{width:40px;height:40px;border-radius:12px;background:conic-gradient(from 0deg,var(--acc),oklch(0.7 0.2 200),var(--acc));animation:spin 4s linear infinite}
.card h3{margin:16px 0 8px}.card p{color:var(--mute)}
@keyframes float{50%{transform:translateY(-10px)}}@keyframes spin{to{transform:rotate(1turn)}}
.stats{display:flex;justify-content:space-around;padding:96px 48px}
.stat{text-align:center}.num{display:block;font-size:64px;font-variant-numeric:tabular-nums}.stat span{color:var(--mute)}
.reveal{display:grid;grid-template-columns:repeat(8,1fr);gap:16px;padding:96px 48px}
.tile{aspect-ratio:1;border-radius:16px;background:oklch(0.5 0.15 calc(var(--i)*9));animation:pop linear both;animation-timeline:view();animation-range:entry 0% cover 40%}
@keyframes pop{from{opacity:0;transform:scale(.6) rotate(-12deg)}}
.quotes{position:relative;height:320px;display:grid;place-items:center}
.quote{position:absolute;font-size:32px;max-width:24ch;text-align:center;opacity:0;transform:translateY(16px);transition:opacity .6s,transform .6s}
.quote.on{opacity:1;transform:none}
.pricing{display:flex;gap:24px;justify-content:center;padding:96px 48px}
.plan{position:relative;overflow:hidden;width:300px;padding:32px;border-radius:24px;background:oklch(1 0 0/.05)}
.plan::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,transparent 30%,oklch(1 0 0/.12) 50%,transparent 70%);transform:translateX(-100%);animation:shine 2.4s ease-in-out infinite}
@keyframes shine{to{transform:translateX(100%)}}
.price{font-size:48px;margin:8px 0 24px}
.pop{box-shadow:0 0 0 2px var(--acc)}
.cta{padding:96px 48px;display:grid;place-items:center}
.ring{position:relative;padding:64px 96px;border-radius:32px;text-align:center;isolation:isolate}
.ring::before{content:"";position:absolute;inset:-2px;z-index:-1;border-radius:inherit;background:conic-gradient(from var(--a),var(--acc),oklch(0.7 0.2 200),oklch(0.7 0.2 340),var(--acc));animation:turn 4s linear infinite}
.ring::after{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;background:var(--bg)}
@property --a{syntax:"<angle>";inherits:false;initial-value:0deg}
@keyframes turn{to{--a:360deg}}
.ring h2{font-size:48px;margin-bottom:24px}
.foot{display:grid;grid-template-columns:repeat(4,1fr);gap:24px;padding:64px 48px;color:var(--mute)}
.foot a{display:block;margin-top:8px}
`

  const js = `// Particle field: 500 points with links between near neighbours, every frame.
const c = document.getElementById('field'), g = c.getContext('2d')
const N = 500, P = []
function size(){ const d = devicePixelRatio || 1; c.width = c.clientWidth * d; c.height = c.clientHeight * d; g.setTransform(d,0,0,d,0,0) }
size(); addEventListener('resize', size)
for (let i = 0; i < N; i++) P.push({ x: Math.random()*c.clientWidth, y: Math.random()*c.clientHeight, vx: (Math.random()-.5)*.6, vy: (Math.random()-.5)*.6 })
function tick(){
  const w = c.clientWidth, h = c.clientHeight
  g.clearRect(0,0,w,h)
  g.fillStyle = 'rgba(255,255,255,.7)'
  for (const p of P){ p.x=(p.x+p.vx+w)%w; p.y=(p.y+p.vy+h)%h; g.fillRect(p.x,p.y,2,2) }
  g.strokeStyle = 'rgba(160,140,255,.12)'; g.beginPath()
  for (let i = 0; i < N; i += 2) for (let j = i + 1; j < Math.min(N, i + 40); j++){
    const a = P[i], b = P[j], dx = a.x-b.x, dy = a.y-b.y
    if (dx*dx + dy*dy < 9000){ g.moveTo(a.x,a.y); g.lineTo(b.x,b.y) }
  }
  g.stroke(); requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
// Counters that keep ticking.
const nums = [...document.querySelectorAll('.num')]
let t0 = performance.now()
function count(t){ const k = ((t - t0) % 4000) / 4000; for (const n of nums) n.textContent = Math.round(n.dataset.to * k).toLocaleString(); requestAnimationFrame(count) }
requestAnimationFrame(count)
// Carousel.
const qs = [...document.querySelectorAll('.quote')]; let q = 0
setInterval(() => { qs[q].classList.remove('on'); q = (q + 1) % qs.length; qs[q].classList.add('on') }, 2500)
`
  return { 'index.html': html, 'styles.css': css, 'script.js': js }
}
