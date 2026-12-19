// Heavy pages for the performance bench (planning 21): what people really put on the canvas when they
// design a landing page. Four kinds, each 1440 x 900, with the libraries copied in like an agent does:
//   webgl   Three.js scene with bloom
//   scroll  GSAP ScrollTrigger and Lenis over an 8,000 px page that scrolls by itself
//   video   autoplaying video under blurred glass panels
//   css     scripts/heavy-landing.mjs (blobs, marquee, 2D canvas)
// Each page counts its own frames in window.__kit, so the bench can read every object's real rate.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { heavyLanding } from './heavy-landing.mjs'

const repo = resolve(import.meta.dirname, '..')
const modules = join(repo, 'node_modules')
export const VIEWPORT = { width: 1440, height: 900 }
const GAP = 40
const range = (n) => Array.from({ length: n }, (_, i) => i)

/** Runs first in every page. `drawn` is the page's own loop, so a paused or slowed page shows it.
 * Pages that share a process get their callbacks several times in one screen frame (same frame time):
 * `drawn` counts frames, `calls` every callback. */
const COUNT = `<script>
window.__kit = { drawn: 0, calls: 0, lost: 0, restored: 0, readyAt: 0, loaf: 0, blocked: 0 }
{
  const k = window.__kit
  let last = -1
  const loop = (t) => { k.calls++; if (t !== last) k.drawn++; last = t; if (!k.readyAt) k.readyAt = Date.now(); requestAnimationFrame(loop) }
  addEventListener('load', () => requestAnimationFrame(loop))
  addEventListener('webglcontextlost', () => k.lost++, true)
  addEventListener('webglcontextrestored', () => k.restored++, true)
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { k.loaf++; k.blocked += e.blockingDuration } })
    .observe({ type: 'long-animation-frame' })
}
</script>`

const page = (title, head, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
${COUNT}
<link rel="stylesheet" href="styles.css">
${head}</head><body>
${body}
</body></html>
`

/** A module and everything it imports by relative path, as [path in node_modules/three, ...]. */
function threeFiles(entries) {
  const seen = new Set()
  const walk = (file) => {
    if (seen.has(file)) return
    seen.add(file)
    const src = readFileSync(join(modules, 'three', file), 'utf8')
    for (const m of src.matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g))
      walk(posix.join(posix.dirname(file), m[1]))
  }
  entries.forEach(walk)
  return [...seen]
}
const PASSES = ['EffectComposer', 'RenderPass', 'UnrealBloomPass', 'OutputPass'].map(
  (p) => `examples/jsm/postprocessing/${p}.js`,
)

function webgl(i) {
  const libs = threeFiles(['build/three.module.js', ...PASSES])
  return {
    text: {
      'index.html': page(
        'Orbit',
        `<script type="importmap">{"imports":{"three":"./assets/three/build/three.module.js","three/addons/":"./assets/three/examples/jsm/"}}</script>`,
        `<canvas id="scene"></canvas><main><h1>Orbit ${i + 1}</h1><p>Every order, in motion.</p></main>
<script type="module" src="script.js"></script>`,
      ),
      'styles.css': `body{margin:0;background:#07070c;color:#fff;font:16px/1.5 system-ui,sans-serif;overflow:hidden}
#scene{position:fixed;inset:0;width:100%;height:100%}
main{position:relative;padding:320px 96px}h1{margin:0;font-size:112px;line-height:1;letter-spacing:-.03em}`,
      'script.js': `import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

const canvas = document.getElementById('scene')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.setSize(innerWidth, innerHeight, false)
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100)
camera.position.set(0, 2, 13)
scene.add(new THREE.HemisphereLight(0xaac4ff, 0x220a33, 1.2))
const key = new THREE.DirectionalLight(0xffffff, 3)
key.position.set(4, 8, 6)
scene.add(key)
const COUNT = 1200
const mesh = new THREE.InstancedMesh(
  new THREE.IcosahedronGeometry(0.16, 2),
  new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.5 }),
  COUNT,
)
const m = new THREE.Object3D()
const c = new THREE.Color()
for (let n = 0; n < COUNT; n++) mesh.setColorAt(n, c.setHSL((${i * 0.13} + (n / COUNT) * 0.25) % 1, 0.8, 0.6))
scene.add(mesh)
const composer = new EffectComposer(renderer)
composer.addPass(new RenderPass(scene, camera))
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.6, 0.5, 0.6))
composer.addPass(new OutputPass())
renderer.setAnimationLoop((t) => {
  const s = t / 1000
  for (let n = 0; n < COUNT; n++) {
    const a = (n / COUNT) * Math.PI * 2 * 12 + s * 0.4
    const r = 3 + Math.sin(n * 0.35 + s) * 1.4
    m.position.set(Math.cos(a) * r, (n / COUNT - 0.5) * 7, Math.sin(a) * r)
    m.rotation.set(s + n, s * 0.5, 0)
    m.updateMatrix()
    mesh.setMatrixAt(n, m.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
  composer.render()
})
`,
    },
    copy: libs.map((f) => [join(modules, 'three', f), `assets/three/${f}`]),
  }
}

function scroll(i) {
  const sections = range(8)
    .map(
      (n) =>
        `<section><h2>Chapter ${n + 1}</h2><div class="row">${range(12)
          .map((t) => `<div class="tile" style="--h:${(i * 40 + n * 25 + t * 6) % 360}"></div>`)
          .join('')}</div></section>`,
    )
    .join('')
  return {
    text: {
      'index.html': page(
        'Chapters',
        '',
        `${sections}<script src="assets/gsap.min.js"></script><script src="assets/ScrollTrigger.min.js"></script>
<script src="assets/lenis.min.js"></script><script src="script.js"></script>`,
      ),
      'styles.css': `body{margin:0;background:#f5f2ec;color:#1a1a1a;font:16px/1.5 system-ui,sans-serif}
section{height:1000px;box-sizing:border-box;padding:120px 96px;overflow:hidden}h2{margin:0 0 48px;font-size:96px;line-height:1}
.row{display:grid;grid-template-columns:repeat(6,1fr);gap:24px}
.tile{aspect-ratio:1;border-radius:24px;background:linear-gradient(135deg,hsl(var(--h) 80% 65%),hsl(calc(var(--h) + 50) 80% 45%));box-shadow:0 20px 50px rgb(0 0 0/.25)}`,
      'script.js': `gsap.registerPlugin(ScrollTrigger)
const lenis = new Lenis()
lenis.on('scroll', ScrollTrigger.update)
gsap.ticker.add((t) => lenis.raf(t * 1000))
gsap.ticker.lagSmoothing(0)
for (const s of document.querySelectorAll('section')) {
  const scrollTrigger = { trigger: s, start: 'top bottom', end: 'bottom top', scrub: true }
  gsap.fromTo(s.querySelector('h2'), { x: 300 }, { x: -300, ease: 'none', scrollTrigger })
  gsap.fromTo(s.querySelectorAll('.tile'), { y: 160, rotate: -12, scale: 0.8 }, { y: -80, rotate: 8, scale: 1, stagger: 0.04, ease: 'none', scrollTrigger })
}
let down = true
const travel = () => {
  lenis.scrollTo(down ? 'bottom' : 'top', { duration: 12, easing: (t) => t, onComplete: travel })
  down = !down
}
addEventListener('load', travel)
`,
    },
    copy: [
      [join(modules, 'gsap/dist/gsap.min.js'), 'assets/gsap.min.js'],
      [join(modules, 'gsap/dist/ScrollTrigger.min.js'), 'assets/ScrollTrigger.min.js'],
      [join(modules, 'lenis/dist/lenis.min.js'), 'assets/lenis.min.js'],
    ],
  }
}

/** Six seconds of 720p, made once and kept in bench/ (not in git). */
function clip() {
  const file = join(repo, 'bench', 'heavy-kit.mp4')
  if (existsSync(file)) return file
  mkdirSync(dirname(file), { recursive: true })
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file],
  ])
  return file
}

function video(i) {
  return {
    text: {
      'index.html': page(
        'Reel',
        '',
        `<video src="assets/clip.mp4" autoplay muted loop playsinline></video>
<main><h1>Reel ${i + 1}</h1><div class="glass">${range(6)
          .map(
            (n) =>
              `<article style="--i:${n}"><b>Scene ${n + 1}</b><p>Shot on location.</p></article>`,
          )
          .join('')}</div></main>`,
      ),
      'styles.css': `body{margin:0;background:#000;color:#fff;font:16px/1.5 system-ui,sans-serif;overflow:hidden}
video{position:fixed;inset:0;width:100%;height:100%;object-fit:cover}
main{position:relative;padding:96px}h1{margin:0 0 64px;font-size:112px;line-height:1}
.glass{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
article{padding:40px;border-radius:24px;background:rgb(255 255 255/.12);backdrop-filter:blur(24px) saturate(1.5);animation:bob 4s ease-in-out calc(var(--i)*-.6s) infinite alternate}
@keyframes bob{to{transform:translateY(-24px)}}`,
    },
    copy: [[clip(), 'assets/clip.mp4']],
  }
}

function css() {
  const files = heavyLanding()
  return {
    text: { ...files, 'index.html': files['index.html'].replace('<head>', `<head>${COUNT}`) },
    copy: [],
  }
}

export const KINDS = { webgl, scroll, video, css }

/**
 * Writes a throwaway workspace of `n` heavy objects in one grid that all fits on screen.
 * @param {string} out a folder named workspace-*, emptied first
 * @param {number} n
 * @param {(keyof typeof KINDS)[]} mix
 */
export function heavyWorkspace(out, n, mix = ['webgl', 'scroll', 'video', 'css']) {
  if (!/[\\/]workspace-[a-z0-9-]+$/.test(out)) throw new Error(`not a throwaway workspace: ${out}`)
  rmSync(out, { recursive: true, force: true })
  const cols = n <= 4 ? n : n <= 12 ? 4 : n <= 24 ? 6 : 8
  const createdAt = '2026-12-19T09:00:00.000Z'
  const round = { id: 'round-001', name: `Heavy x${n}`, prompt: 'heavy pages', createdAt }
  const objects = {}
  for (const i of range(n)) {
    const kind = mix[i % mix.length]
    const id = `object-${String(i + 1).padStart(3, '0')}`
    const dir = join(out, 'objects', id)
    const { text, copy } = KINDS[kind](i)
    const hash = createHash('sha256')
    for (const [path, body] of Object.entries(text)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), body)
      hash.update(`${path}\0${body}`)
    }
    for (const [from, path] of copy) cpSync(from, join(dir, path))
    const manifest = {
      ...{ schema: 1, id, name: `${kind} ${i + 1}`, round: round.id, revision: 1 },
      ...{ contentHash: hash.digest('hex'), viewport: VIEWPORT, entry: 'index.html' },
      ...{ createdAt, updatedAt: createdAt, createdBy: 'agent', lastEditBy: 'agent' },
    }
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    objects[id] = {
      x: (i % cols) * (VIEWPORT.width + GAP),
      y: 80 + Math.floor(i / cols) * (VIEWPORT.height + GAP),
      ...VIEWPORT,
      z: i + 1,
      hidden: false,
    }
  }
  const workspace = {
    schema: 1,
    nextObject: n + 1,
    nextRound: 2,
    camera: { x: 0, y: 0, zoom: 0.1 },
    rounds: [{ ...round, origin: { x: 0, y: 0 }, collapsed: false }],
    objects,
  }
  writeFileSync(join(out, 'workspace.json'), `${JSON.stringify(workspace, null, 2)}\n`)
}
