// Generates realistic stand-in objects for tests and benchmarks (planning/10 §4).
//
//   node scripts/standins.mjs --out workspace-bench --rounds 20 --per 5 [--offline] [--seed 7]
//
// Writes <out>/objects/<id>/{index.html,styles.css,script.js,manifest.json} and <out>/workspace.json
// laid out as round rows (planning/03 §3). Mix: static cards, Tailwind (CDN) sections, motion,
// canvas/rAF animation, forms. --offline swaps CDN scripts for local CSS so runs don't need the network.
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { heavyLanding } from './heavy-landing.mjs'

const { values } = parseArgs({
  options: {
    out: { type: 'string', default: 'workspace-bench' },
    rounds: { type: 'string', default: '20' },
    per: { type: 'string', default: '5' },
    seed: { type: 'string', default: '7' },
    offline: { type: 'boolean', default: false },
    clean: { type: 'boolean', default: true },
    // Extra round of heavy animated landing pages (scripts/heavy-landing.mjs), 1440 x 3200 each.
    heavy: { type: 'string', default: '0' },
  },
})

const out = resolve(values.out)
const ROUNDS = Number(values.rounds)
const PER = Number(values.per)
const OFFLINE = values.offline

// Deterministic PRNG (mulberry32) so every run produces the same set.
let s = Number(values.seed) >>> 0
const rand = () => {
  s = (s + 0x6d2b79f5) >>> 0
  let t = s
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = (a) => a[Math.floor(rand() * a.length)]
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1))

const HUES = [210, 250, 280, 330, 20, 40, 150, 180]
const TOPICS = [
  'pricing card',
  'hero section',
  'signup form',
  'dashboard stats',
  'feature grid',
  'testimonial',
  'navigation bar',
  'product card',
  'onboarding step',
  'settings panel',
]
const STYLES = [
  'denser',
  'airier',
  'bolder type',
  'softer colors',
  'more motion',
  'dark mode',
  'playful',
  'minimal',
]
const PLANS = ['Starter', 'Pro', 'Team', 'Studio', 'Scale']

const html = (title, body, { head = '', script = true } = {}) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${head}<link rel="stylesheet" href="styles.css">
</head>
<body>
${body}
${script ? '<script src="script.js"></script>\n' : ''}</body>
</html>
`

const baseCss = (
  h,
) => `:root { --hue: ${h}; --accent: hsl(var(--hue) 80% 55%); --ink: #111; --muted: #667; --bg: #fafafa; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); background: var(--bg); }
`

// --- kinds -------------------------------------------------------------------------------------

function staticCard(name, h) {
  const plans = PLANS.slice(0, int(2, 4))
  const cards = plans
    .map(
      (p, i) => `  <article class="card${i === 1 ? ' featured' : ''}">
    <h2>${p}</h2>
    <p class="price"><span>$${(i + 1) * int(8, 15)}</span>/mo</p>
    <ul>${['Unlimited projects', 'Priority support', 'Custom domains', 'Analytics', 'SSO']
      .slice(0, int(3, 5))
      .map((f) => `<li>${f}</li>`)
      .join('')}</ul>
    <button>Choose ${p}</button>
  </article>`,
    )
    .join('\n')
  return {
    'index.html': html(name, `<main class="grid">\n${cards}\n</main>`),
    'styles.css': `${baseCss(h)}.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: ${int(12, 32)}px; padding: 48px; }
.card { background: #fff; border: 1px solid #e5e5ea; border-radius: ${int(8, 20)}px; padding: ${int(20, 36)}px; }
.card.featured { border-color: var(--accent); box-shadow: 0 8px 30px hsl(var(--hue) 80% 50% / .18); }
.price span { font-size: ${int(32, 48)}px; font-weight: 700; }
ul { padding-left: 18px; color: var(--muted); }
button { width: 100%; padding: 10px; border: 0; border-radius: 8px; background: var(--accent); color: #fff; font: inherit; cursor: pointer; }
button:hover { filter: brightness(1.1); }
`,
    'script.js': `document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { b.textContent = 'Selected ✓' }))\n`,
  }
}

function tailwindSection(name, h) {
  const head = OFFLINE ? '' : '<script src="https://cdn.tailwindcss.com"></script>\n'
  const body = `<section class="tw hero min-h-screen flex flex-col items-center justify-center gap-6 px-8 text-center">
  <span class="pill rounded-full px-3 py-1 text-sm">New · v${int(2, 9)}.${int(0, 9)}</span>
  <h1 class="text-5xl font-bold tracking-tight max-w-2xl">Ship ${pick(['interfaces', 'variants', 'ideas', 'prototypes'])} ${pick(['faster', 'calmer', 'together', 'today'])}</h1>
  <p class="text-lg max-w-xl opacity-70">A ${pick(STYLES)} take on the ${name.toLowerCase()}, generated as a stand-in.</p>
  <div class="flex gap-3"><a class="cta rounded-lg px-5 py-3 font-medium" href="#">Get started</a><a class="ghost rounded-lg px-5 py-3" href="#">Learn more</a></div>
</section>`
  return {
    'index.html': html(name, body, { head }),
    'styles.css': `${baseCss(h)}.hero { background: radial-gradient(circle at 30% 20%, hsl(var(--hue) 90% 92%), var(--bg) 60%); }
.pill { background: hsl(var(--hue) 80% 92%); color: hsl(var(--hue) 70% 35%); }
.cta { background: var(--accent); color: #fff; text-decoration: none; }
.ghost { color: var(--ink); text-decoration: none; border: 1px solid #ddd; }
/* fallback utilities when Tailwind is not loaded (offline) */
.flex{display:flex}.flex-col{flex-direction:column}.items-center{align-items:center}.justify-center{justify-content:center}.gap-6{gap:24px}.gap-3{gap:12px}.px-8{padding-left:32px;padding-right:32px}.text-center{text-align:center}.min-h-screen{min-height:100vh}.rounded-full{border-radius:999px}.rounded-lg{border-radius:10px}.px-3{padding-left:12px;padding-right:12px}.py-1{padding-top:4px;padding-bottom:4px}.px-5{padding-left:20px;padding-right:20px}.py-3{padding-top:12px;padding-bottom:12px}.text-5xl{font-size:48px;line-height:1.1}.font-bold{font-weight:700}.max-w-2xl{max-width:42rem}.max-w-xl{max-width:36rem}.text-lg{font-size:18px}.opacity-70{opacity:.7}
`,
    'script.js': `document.querySelectorAll('a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); a.style.transform = 'scale(.96)'; setTimeout(() => (a.style.transform = ''), 120) }))\n`,
  }
}

function motion(name, h) {
  const n = int(6, 14)
  const head = OFFLINE
    ? ''
    : '<script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>\n'
  const tiles = Array.from(
    { length: n },
    (_, i) => `<div class="tile" style="--i:${i}"><b>${i + 1}</b></div>`,
  ).join('')
  return {
    'index.html': html(
      name,
      `<main><h1>${name}</h1><div class="tiles">${tiles}</div><p class="ticker">Frames: <output>0</output></p></main>`,
      { head },
    ),
    'styles.css': `${baseCss(h)}main { padding: 40px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 14px; }
.tile { aspect-ratio: 1; border-radius: 16px; display: grid; place-items: center; color: #fff;
  background: linear-gradient(135deg, hsl(calc(var(--hue) + var(--i) * 12) 80% 60%), hsl(calc(var(--hue) + var(--i) * 12 + 40) 80% 45%));
  animation: bob ${int(14, 30) / 10}s ease-in-out calc(var(--i) * -.2s) infinite alternate; transition: transform .2s; }
.tile:hover { transform: scale(1.08) rotate(-3deg); }
@keyframes bob { to { translate: 0 -10px; } }
`,
    'script.js': `let frames = 0
const out = document.querySelector('output')
const tick = () => { frames++; if (frames % 10 === 0) out.textContent = frames; requestAnimationFrame(tick) }
requestAnimationFrame(tick)
if (window.gsap) gsap.from('.tile', { opacity: 0, y: 30, stagger: 0.05, duration: 0.6, ease: 'power2.out' })
`,
  }
}

function canvasAnim(name, h) {
  const count = int(80, 260)
  return {
    'index.html': html(
      name,
      `<canvas id="c"></canvas><div class="hud"><h1>${name}</h1><p>${count} particles · <span id="fps">–</span> fps</p></div>`,
    ),
    'styles.css': `${baseCss(h)}body { background: #0b0b10; color: #eee; overflow: hidden; }
canvas { position: fixed; inset: 0; width: 100%; height: 100%; }
.hud { position: fixed; left: 32px; bottom: 24px; }
.hud h1 { margin: 0; font-size: 28px; }
`,
    'script.js': `const c = document.getElementById('c'), x = c.getContext('2d')
const fit = () => { c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio }
addEventListener('resize', fit); fit()
const P = Array.from({ length: ${count} }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - .5) / 400, vy: (Math.random() - .5) / 400, r: 1 + Math.random() * 3 }))
let last = performance.now(), n = 0, acc = 0
const fpsEl = document.getElementById('fps')
function frame(t) {
  n++; acc += t - last; last = t; if (acc > 1000) { fpsEl.textContent = n; n = 0; acc = 0 }
  x.fillStyle = 'rgba(11,11,16,.25)'; x.fillRect(0, 0, c.width, c.height)
  for (const p of P) {
    p.x = (p.x + p.vx + 1) % 1; p.y = (p.y + p.vy + 1) % 1
    x.beginPath(); x.arc(p.x * c.width, p.y * c.height, p.r * devicePixelRatio, 0, 6.283)
    x.fillStyle = 'hsl(${h} 90% ' + (50 + p.r * 8) + '%)'; x.fill()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
`,
  }
}

function form(name, h) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="hsl(${h} 80% 60%)"/><stop offset="1" stop-color="hsl(${h + 60} 80% 50%)"/></linearGradient></defs><rect width="320" height="200" rx="16" fill="url(#g)"/><circle cx="${int(60, 260)}" cy="${int(40, 160)}" r="${int(20, 60)}" fill="#fff" opacity=".35"/></svg>`
  return {
    'index.html': html(
      name,
      `<main class="wrap"><img src="assets/art.svg" alt="" width="320" height="200">
<form novalidate>
  <h1>${name}</h1>
  <label>Email <input name="email" type="email" placeholder="you@example.com"></label>
  <label>Password <input name="pw" type="password" placeholder="8+ characters"></label>
  <label class="row"><input type="checkbox" name="terms"> I agree to the terms</label>
  <p class="msg" aria-live="polite"></p>
  <button>Create account</button>
</form></main>`,
    ),
    'styles.css': `${baseCss(h)}.wrap { display: flex; gap: 40px; align-items: center; justify-content: center; min-height: 100vh; padding: 32px; }
form { display: grid; gap: 14px; width: 320px; }
label { display: grid; gap: 6px; font-size: 13px; color: var(--muted); }
label.row { display: flex; align-items: center; gap: 8px; }
input[type=email], input[type=password] { padding: 10px 12px; border: 1px solid #ddd; border-radius: 8px; font: inherit; }
input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.msg { min-height: 1.5em; margin: 0; color: #c22; }
.msg.ok { color: #1a7f37; }
button { padding: 11px; border: 0; border-radius: 8px; background: var(--accent); color: #fff; font: inherit; }
`,
    'script.js': `const f = document.querySelector('form'), msg = document.querySelector('.msg')
f.addEventListener('submit', (e) => {
  e.preventDefault()
  const d = new FormData(f)
  if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(d.get('email'))) return void (msg.className = 'msg', msg.textContent = 'Enter a valid email')
  if (String(d.get('pw')).length < 8) return void (msg.className = 'msg', msg.textContent = 'Password needs 8+ characters')
  if (!d.get('terms')) return void (msg.className = 'msg', msg.textContent = 'Please accept the terms')
  msg.className = 'msg ok'; msg.textContent = 'Account created ✓'
})
`,
    'assets/art.svg': svg,
  }
}

// share of each kind (planning/10 §4)
const KINDS = [
  [0.3, staticCard, { width: 1100, height: 700 }],
  [0.25, tailwindSection, { width: 1280, height: 800 }],
  [0.2, motion, { width: 1000, height: 760 }],
  [0.15, canvasAnim, { width: 1000, height: 640 }],
  [0.1, form, { width: 1000, height: 640 }],
]
const pickKind = () => {
  let r = rand()
  for (const k of KINDS) {
    r -= k[0]
    if (r < 0) return k
  }
  return KINDS[0]
}

// --- write -------------------------------------------------------------------------------------

if (values.clean) rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'objects'), { recursive: true })

const sha = (b) => createHash('sha256').update(b).digest('hex')
const now = new Date('2026-12-12T09:00:00Z').getTime()
const ROW_GAP = 400
const COL_GAP = 160
const workspace = {
  schema: 1,
  nextObject: 1,
  nextRound: 1,
  camera: { x: 0, y: 0, zoom: 0.1 },
  rounds: [],
  objects: {},
}
let y = 0
let objN = 0

for (let r = 1; r <= ROUNDS; r++) {
  const topic = pick(TOPICS)
  const style = pick(STYLES)
  const roundId = `round-${String(r).padStart(3, '0')}`
  const createdAt = new Date(now + r * 600_000).toISOString()
  workspace.rounds.push({
    id: roundId,
    name: `${topic[0].toUpperCase()}${topic.slice(1)} — ${style}`,
    prompt: `${PER} variants of the ${topic}, ${style}`,
    createdAt,
    origin: { x: 0, y },
    collapsed: false,
  })
  let x = 0
  let rowH = 0
  for (let i = 0; i < PER; i++) {
    objN++
    const id = `object-${String(objN).padStart(3, '0')}`
    const [, make, viewport] = pickKind()
    const h = pick(HUES)
    const name = `${topic[0].toUpperCase()}${topic.slice(1)} ${String.fromCharCode(65 + i)}`
    const files = make(name, h)
    const dir = join(out, 'objects', id)
    const hashes = []
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), body)
      hashes.push(`${path}\0${sha(body)}`)
    }
    const manifest = {
      schema: 1,
      id,
      name,
      round: roundId,
      revision: 1,
      contentHash: sha(hashes.sort().join('\n')),
      viewport,
      entry: 'index.html',
      createdAt,
      updatedAt: createdAt,
      createdBy: 'agent',
      lastEditBy: 'agent',
    }
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    workspace.objects[id] = {
      x,
      y: y + 80,
      width: viewport.width,
      height: viewport.height,
      z: objN,
      hidden: false,
      standin: make.name,
    }
    x += viewport.width + COL_GAP
    rowH = Math.max(rowH, viewport.height)
  }
  y += 80 + rowH + ROW_GAP
}
const HEAVY = Number(values.heavy)
if (HEAVY > 0) {
  const roundId = `round-${String(ROUNDS + 1).padStart(3, '0')}`
  const createdAt = new Date(now + (ROUNDS + 1) * 600_000).toISOString()
  workspace.rounds.push({
    id: roundId,
    name: 'Heavy landing pages',
    prompt: 'animated landing page',
    createdAt,
    origin: { x: 0, y },
    collapsed: false,
  })
  let x = 0
  for (let i = 0; i < HEAVY; i++) {
    objN++
    const id = `object-${String(objN).padStart(3, '0')}`
    const viewport = { width: 1440, height: 3200 }
    const files = heavyLanding()
    const dir = join(out, 'objects', id)
    mkdirSync(dir, { recursive: true })
    const hashes = []
    for (const [path, body] of Object.entries(files)) {
      writeFileSync(join(dir, path), body)
      hashes.push(`${path}\0${sha(body)}`)
    }
    const name = `Heavy landing ${String.fromCharCode(65 + i)}`
    writeFileSync(
      join(dir, 'manifest.json'),
      `${JSON.stringify({ schema: 1, id, name, round: roundId, revision: 1, contentHash: sha(hashes.sort().join('\n')), viewport, entry: 'index.html', createdAt, updatedAt: createdAt, createdBy: 'agent', lastEditBy: 'agent' }, null, 2)}\n`,
    )
    workspace.objects[id] = {
      x,
      y: y + 80,
      width: viewport.width,
      height: viewport.height,
      z: objN,
      hidden: false,
      standin: 'heavyLanding',
    }
    x += viewport.width + COL_GAP
  }
}
workspace.nextObject = objN + 1
workspace.nextRound = ROUNDS + (HEAVY > 0 ? 2 : 1)
writeFileSync(join(out, 'workspace.json'), `${JSON.stringify(workspace, null, 2)}\n`)
console.log(`wrote ${objN} objects in ${ROUNDS} rounds to ${out}${OFFLINE ? ' (offline)' : ''}`)
