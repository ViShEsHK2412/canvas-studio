// Builds the Windows desktop app (roadmap Phase 6 step 7):
//   1. the canvas app (vite build), 2. the server as one ESM bundle (Node won't strip types in a
//   packaged app), 3. a stage folder Electron runs from, 4. electron-builder → NSIS per-user installer.
//   node scripts/desktop-build.mjs [--dir]   (--dir: unpacked app only, no installer)
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build as electronBuild } from 'electron-builder'
import { build } from 'esbuild'

const repo = resolve(import.meta.dirname, '..')
const out = join(repo, 'apps/desktop/build')
const stage = join(out, 'stage')
const onlyDir = process.argv.includes('--dir')
// One version for the installer and its update feed (planning 17 D3): raise it for each release.
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version
// Where installed apps look for releases (latest.yml and the installer, as built into dist/).
// `canvas update --feed <url>` changes it on one machine.
const feed =
  process.env.CANVAS_UPDATE_FEED ??
  'https://github.com/ViShEsHK2412/canvas-studio/releases/latest/download'
const electronVersion = JSON.parse(
  readFileSync(join(repo, 'node_modules/electron/package.json'), 'utf8'),
).version

rmSync(out, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })

console.log('1/4 canvas app')
execSync('npm run build -w @canvas/canvas', { cwd: repo, stdio: 'inherit' })
cpSync(join(repo, 'apps/canvas/dist'), join(stage, 'app'), { recursive: true })

console.log('2/4 server bundle')
await build({
  entryPoints: [join(repo, 'apps/server/src/main.ts')],
  outfile: join(stage, 'server/main.mjs'),
  bundle: true,
  platform: 'node',
  // jsonc-parser's default (UMD) build loads its parts with require calls a bundle can't follow.
  mainFields: ['module', 'main'],
  format: 'esm',
  target: 'node24',
  // Dev-only (Vite) or never used inside the app (headless Chrome, optional ws addons).
  external: ['vite', 'playwright-core', 'bufferutil', 'utf-8-validate', 'fsevents'],
  // CommonJS dependencies (ws, chokidar) call require() on Node built-ins.
  banner: {
    js: "import { createRequire as __canvasRequire } from 'node:module'; const require = __canvasRequire(import.meta.url);",
  },
  logLevel: 'warning',
})
// The server reads the object stub and inspector at run time (CANVAS_RUNTIME_DIR, set by main.mjs).
for (const f of ['stub.js', 'inspect.js'])
  cpSync(join(repo, 'packages/runtime/src', f), join(stage, 'server/runtime', f))
// Tailwind's own sheets, for the approximate build of a trusted repo without its compiler (17 B3).
for (const f of ['index.css', 'theme.css', 'preflight.css', 'utilities.css'])
  cpSync(join(repo, 'node_modules/tailwindcss', f), join(stage, 'server/tailwind', f))
// Page scripts the bundle reads from its own folder at startup.
for (const dir of ['objects', 'quality'])
  for (const f of readdirSync(join(repo, 'apps/server/src', dir)))
    if (f.endsWith('-page.js'))
      cpSync(join(repo, 'apps/server/src', dir, f), join(stage, 'server', f))

console.log('3/4 stage')
// Bundled, not copied: main imports the hub and @canvas/projects (planning 17).
await build({
  entryPoints: [join(repo, 'apps/desktop/main.mjs')],
  outfile: join(stage, 'main.mjs'),
  bundle: true,
  platform: 'node',
  // jsonc-parser's default (UMD) build loads its parts with require calls a bundle can't follow.
  mainFields: ['module', 'main'],
  format: 'esm',
  target: 'node24',
  external: ['electron'],
  // electron-updater is CommonJS and calls require('electron') and Node built-ins.
  banner: {
    js: "import { createRequire as __canvasRequire } from 'node:module'; const require = __canvasRequire(import.meta.url);",
  },
  logLevel: 'warning',
})
// The `canvas` command (planning 17 A9): one bundle canvas.exe runs on the app's runtime.
await build({
  entryPoints: [join(repo, 'apps/cli/src/main.ts')],
  outfile: join(stage, 'cli/canvas.mjs'),
  bundle: true,
  platform: 'node',
  // jsonc-parser's default (UMD) build loads its parts with require calls a bundle can't follow.
  mainFields: ['module', 'main'],
  format: 'esm',
  target: 'node24',
  banner: {
    js: "import { createRequire as __canvasRequire } from 'node:module'; const require = __canvasRequire(import.meta.url);",
  },
  logLevel: 'warning',
})
// canvas.exe, from the C# compiler that ships with Windows (.NET Framework 4).
const launcher = join(out, 'canvas.exe')
const csc = join(process.env.WINDIR ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
execSync(
  `"${csc}" -nologo -optimize -out:"${launcher}" "${join(repo, 'apps/desktop/installer/canvas-launcher.cs')}"`,
  { stdio: 'inherit' },
)
writeFileSync(
  join(stage, 'package.json'),
  JSON.stringify(
    {
      name: 'canvas-studio',
      productName: 'Canvas Studio',
      version,
      description: 'Canvas Studio',
      type: 'module',
      main: 'main.mjs',
    },
    null,
    2,
  ),
)

console.log('4/4 electron-builder')
await electronBuild({
  projectDir: stage,
  publish: 'never',
  config: {
    appId: 'studio.canvas.desktop',
    productName: 'Canvas Studio',
    electronVersion,
    electronDist: join(repo, 'node_modules/electron/dist'),
    directories: { output: join(out, 'dist') },
    // Writes resources/app-update.yml; nothing is uploaded (publish: 'never' above).
    publish: { provider: 'generic', url: feed },
    // The server child is forked from these files; plain files keep that simple.
    asar: false,
    npmRebuild: false,
    files: ['**/*'],
    extraFiles: [{ from: launcher, to: 'canvas.exe' }],
    win: { target: onlyDir ? 'dir' : 'nsis' },
    // Pages, for the "Add canvas to PATH" box; per user, so no admin prompt.
    nsis: {
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: false,
      include: join(repo, 'apps/desktop/installer/installer.nsh'),
    },
  },
})
console.log(`done: ${join(out, 'dist')}`)
