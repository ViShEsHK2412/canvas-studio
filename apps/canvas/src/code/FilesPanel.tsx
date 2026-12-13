// The files panel (plan 11 steps 1-3): the selected object's whole files in tabs, docked on the
// right. It follows the selection, keeps Windows line endings, and saves as you type:
//
// - CSS applies live on every keystroke and saves 400 ms after typing stops, unless it no longer
//   parses (then the last good file stays saved and a banner says why).
// - HTML saves after 400 ms; JS too, but only when it parses. A save reloads the object; a script
//   that doesn't parse is never saved, so the object keeps running its last good version.
// - Every save starts from the revision it read. If someone else wrote first (Claude, the CSS block,
//   an editor on disk), the banner offers Use theirs / Keep mine / Compare; nothing is overwritten
//   silently. An outside change to a file you haven't touched just loads into the editor.
// - Runtime errors the object reports show at their line and as a red dot on the tab.

import type { FromObject } from '@canvas/runtime'
import { Button, Dialog, FileBanner, FileList, FilePanel, type FileTab } from '@canvas/ui'
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { CanvasEngine } from '../canvas/engine.ts'
import { ApiError, api, type StoreEvent } from '../state/api.ts'
import { syntaxError } from './cssMap.ts'
import type { Editor, Problem } from './editor.ts'
import s from './filesPanel.module.css'

type EditorModule = typeof import('./editor.ts')
let editorModule: Promise<EditorModule> | null = null
const loadEditor = () => {
  editorModule ??= import('./editor.ts')
  return editorModule
}

const ORDER = ['styles.css', 'index.html', 'script.js']
const ASSETS = '__assets'
const MIN_W = 320
const SAVE_DELAY = 400
const WIDTH_KEY = 'canvas.filesPanel.width'

export interface FilesPanelHandle {
  /** Open on an object, optionally at a file and line (the CSS block's file link). */
  open(id: string, at?: { file: string; line: number }): void
  toggle(id: string | null): void
  /** Store events from the server: outside changes to the open object. */
  storeEvent(e: StoreEvent): void
  /** Messages from objects: runtime errors become diagnostics. */
  message(id: string, msg: FromObject): void
}

interface Loaded {
  id: string
  revision: number
  /** What the server has, per file (the base for the next save). */
  server: Record<string, string>
  assets: string[]
}

interface Conflict {
  files: string[]
  by: string
  revision: number
  theirs: Record<string, string>
}

const byWho = (by: string) =>
  by === 'agent' ? 'Claude' : by === 'user' ? 'The CSS block' : 'Something outside canvas-studio'

/** `rec` without `key`. */
function without<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _, ...rest } = rec
  return rest
}

export function FilesPanel({
  ref,
  engine,
  target,
  notify,
  onOpenChange,
}: {
  ref?: React.Ref<FilesPanelHandle>
  engine: () => CanvasEngine | null
  /** The object the panel should follow (entered, else the one selected), or null. */
  target: string | null
  notify: (level: 'info' | 'warning' | 'error', message: string) => void
  onOpenChange: (open: boolean, width: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 440)
  const [maxW, setMaxW] = useState(() => Math.max(MIN_W, Math.round(window.innerWidth * 0.6)))
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [mine, setMine] = useState<Record<string, string>>({})
  const [tab, setTab] = useState('styles.css')
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [comparing, setComparing] = useState(false)
  const [parseNote, setParseNote] = useState<Record<string, string>>({})
  const [runtime, setRuntime] = useState<Record<string, Problem[]>>({})
  const [mod, setMod] = useState<EditorModule | null>(null)
  /** Unsaved text stands in the way: `next` is the object to switch to, or null to close the panel. */
  const [guard, setGuard] = useState<{ next: string | null } | null>(null)
  /** A save that failed for a reason other than a conflict (offline, server error), per file. */
  const [saveError, setSaveError] = useState<Record<string, string>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  /** The open object went to the trash: offer it back. */
  const [deleted, setDeleted] = useState<string | null>(null)

  const hostRef = useRef<HTMLDivElement>(null)
  const compareRef = useRef<HTMLDivElement>(null)
  const editors = useRef(new Map<string, { editor: Editor; el: HTMLDivElement }>())
  const timers = useRef(new Map<string, number>())
  // One live post and parse per file per frame: on a big sheet each costs ~15 ms, so fast typing
  // would otherwise queue them up.
  const frames = useRef(new Map<string, number>())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const revealAt = useRef<{ file: string; line: number } | null>(null)
  // The latest state, for callbacks that outlive a render (timers, events, the save queue).
  const live = useRef({ loaded, mine, conflict, open })
  live.current = { loaded, mine, conflict, open }

  useEffect(() => onOpenChange(open, width), [open, width, onOpenChange])
  useEffect(() => {
    const onResize = () => setMaxW(Math.max(MIN_W, Math.round(window.innerWidth * 0.6)))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const shownWidth = Math.min(Math.max(width, MIN_W), maxW)

  const files = loaded
    ? [
        ...ORDER.filter((f) => f in loaded.server),
        ...Object.keys(loaded.server)
          .filter((f) => !ORDER.includes(f))
          .sort((a, b) => a.localeCompare(b)),
      ]
    : []

  // --- loading -------------------------------------------------------------------------------

  const wanted = useRef<string | null>(null)
  const load = useCallback(async (id: string) => {
    wanted.current = id
    setLoadError(null)
    setDeleted(null)
    try {
      const o = await api.object(id)
      // Selection moved on while this was in flight: a newer load owns the panel.
      if (wanted.current !== id) return
      setSaveError({})
      setLoaded({ id, revision: o.manifest.revision, server: o.files, assets: o.assets })
      setMine({})
      setConflict(null)
      setComparing(false)
      setParseNote({})
      setRuntime({})
      setTab((t) =>
        t in o.files || t === ASSETS
          ? t
          : (ORDER.find((f) => f in o.files) ?? Object.keys(o.files)[0] ?? ASSETS),
      )
    } catch (e) {
      setLoaded(null)
      setLoadError(`Couldn't read the files: ${(e as Error).message.replace(/\.$/, '')}.`)
    }
  }, [])

  // --- saving --------------------------------------------------------------------------------

  /** Why `file`'s text can't be saved yet (it doesn't parse), or null. */
  const parseProblem = useCallback((file: string, text: string): string | null => {
    if (file.endsWith('.css')) return syntaxError(text)
    if (/\.m?js$/.test(file)) {
      const p = editors.current.get(file)?.editor.parseError()
      return p ? (p.line ? `line ${p.line} doesn't parse` : `doesn't parse (${p.message})`) : null
    }
    return null
  }, [])

  const save = useCallback(
    (file: string) => {
      clearTimeout(timers.current.get(file))
      timers.current.delete(file)
      queue.current = queue.current.then(async () => {
        const { loaded: l, mine: m, conflict: c } = live.current
        const text = m[file]
        if (!l || text === undefined || c) return
        // Never save what doesn't parse, whoever asks (typing, a flush before switching, Keep mine).
        if (parseProblem(file, text)) return
        if (text === l.server[file]) {
          live.current.mine = without(live.current.mine, file)
          setMine((cur) => {
            const { [file]: _, ...rest } = cur
            return rest
          })
          return
        }
        try {
          const r = await api.updateObject(l.id, l.revision, { [file]: text })
          setLoaded((cur) =>
            cur && cur.id === l.id
              ? { ...cur, revision: r.revision, server: { ...cur.server, [file]: text } }
              : cur,
          )
          live.current.loaded = {
            ...l,
            revision: r.revision,
            server: { ...l.server, [file]: text },
          }
          if (live.current.mine[file] === text) live.current.mine = without(live.current.mine, file)
          setMine((cur) => (cur[file] === text ? without(cur, file) : cur))
          // A reload follows an HTML/JS save: the old runtime errors no longer describe it.
          if (!file.endsWith('.css')) setRuntime({})
          setSaveError((cur) => (file in cur ? without(cur, file) : cur))
        } catch (e) {
          const d =
            e instanceof ApiError && e.code === 'conflict'
              ? (e.detail as { revision: number; files: Record<string, string> } | undefined)
              : undefined
          if (d) {
            // They changed other files only: ours still applies on top of theirs.
            if (d.files[file] === l.server[file]) {
              const next = { ...l, revision: d.revision, server: { ...d.files } }
              live.current.loaded = next
              setLoaded(next)
              for (const [f, t] of Object.entries(d.files))
                if (f !== file && live.current.mine[f] === undefined)
                  editors.current.get(f)?.editor.setText(t)
              return void save(file)
            }
            setConflict({ files: [file], by: 'external', revision: d.revision, theirs: d.files })
            return
          }
          // Stays dirty and marked until a save works; retried on the next edit or Try again.
          setSaveError((cur) => ({ ...cur, [file]: (e as Error).message }))
        }
      })
      return queue.current
    },
    [parseProblem],
  )

  const onText = useCallback(
    (file: string, text: string) => {
      const l = live.current.loaded
      if (!l) return
      setMine((cur) => ({ ...cur, [file]: text }))
      live.current.mine = { ...live.current.mine, [file]: text }
      clearTimeout(timers.current.get(file))
      if (frames.current.has(file)) return
      frames.current.set(
        file,
        requestAnimationFrame(() => {
          frames.current.delete(file)
          const cur = live.current.loaded
          const latest = live.current.mine[file]
          if (!cur || cur.id !== l.id || latest === undefined) return
          // CSS goes live as you type, like the CSS block; the stub keeps the last good rules.
          if (file.endsWith('.css')) engine()?.postTo(cur.id, { type: 'css', file, text: latest })
          const bad = parseProblem(file, latest)
          setParseNote((n) => {
            if (!bad && !(file in n)) return n
            const rest = without(n, file)
            return bad ? { ...rest, [file]: bad } : rest
          })
          if (bad) return
          timers.current.set(
            file,
            window.setTimeout(() => void save(file), SAVE_DELAY),
          )
        }),
      )
    },
    [engine, save, parseProblem],
  )

  /** Save what can be saved now; true when nothing is left unsaved. */
  const flushAll = useCallback(async () => {
    for (const f of Object.keys(live.current.mine)) await save(f)
    await queue.current
    return Object.keys(live.current.mine).length === 0
  }, [save])

  /** Closing destroys the editors, so unsaved text must be saved or knowingly discarded first. */
  const closePanel = useCallback(async () => {
    if (Object.keys(live.current.mine).length && !(await flushAll())) {
      setGuard({ next: null })
      return
    }
    setOpen(false)
  }, [flushAll])

  // --- following the selection ----------------------------------------------------------------

  const switchTo = useCallback(
    async (id: string) => {
      if (live.current.loaded?.id === id) return
      if (Object.keys(live.current.mine).length && !(await flushAll())) {
        setGuard({ next: id })
        return
      }
      void load(id)
    },
    [flushAll, load],
  )

  useEffect(() => {
    if (open && target) void switchTo(target)
  }, [open, target, switchTo])

  // Don't lose typing on reload or close of the window.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (Object.keys(live.current.mine).length) e.preventDefault()
    }
    window.addEventListener('beforeunload', before)
    return () => window.removeEventListener('beforeunload', before)
  }, [])

  // --- editors ---------------------------------------------------------------------------------

  // CodeMirror loads the first time the panel opens.
  useEffect(() => {
    if (open && !mod) void loadEditor().then(setMod)
  }, [open, mod])

  // One editor per file of the loaded object; rebuilt when another object loads.
  const loadedId = loaded?.id
  const fileKey = files.join('|')
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuild only when the object or its file list changes; text changes go through setText
  useLayoutEffect(() => {
    const host = hostRef.current
    const l = live.current.loaded
    if (!mod || !host || !l || !open) return
    for (const file of fileKey ? fileKey.split('|') : []) {
      const el = document.createElement('div')
      el.className = s.editor ?? ''
      host.append(el)
      const editor = mod.createEditor(el, {
        file,
        text: l.server[file] ?? '',
        onChange: (text) => onText(file, text),
      })
      editors.current.set(file, { editor, el })
    }
    return () => {
      for (const { editor, el } of editors.current.values()) {
        editor.destroy()
        el.remove()
      }
      editors.current.clear()
    }
  }, [mod, loadedId, fileKey, open])

  // Show only the current tab's editor; jump to a requested line.
  useLayoutEffect(() => {
    for (const [file, { el }] of editors.current) el.hidden = file !== tab || comparing
    const r = revealAt.current
    if (r && editors.current.has(r.file)) {
      revealAt.current = null
      setTab(r.file)
      editors.current.get(r.file)?.editor.reveal(r.line)
    }
  })

  // Diagnostics: runtime errors plus a CSS parse error, per file. Re-run when the editors are rebuilt.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mod/loadedId/fileKey rebuild the editors, which then need their problems again
  useEffect(() => {
    for (const [file, { editor }] of editors.current) {
      const list = [...(runtime[file] ?? [])]
      const note = parseNote[file]
      const line = note && file.endsWith('.css') ? Number(/line (\d+)/.exec(note)?.[1]) : NaN
      if (Number.isFinite(line)) list.push({ line, message: note ?? '', severity: 'error' })
      editor.setProblems(list)
    }
  }, [runtime, parseNote, mod, loadedId, fileKey])

  // --- compare -------------------------------------------------------------------------------

  const compareView = useRef<{ mine(): string; destroy(): void } | null>(null)
  useLayoutEffect(() => {
    const host = compareRef.current
    const file = conflict?.files[0]
    if (!comparing || !mod || !host || !file || !conflict) return
    compareView.current = mod.createCompare(host, {
      file,
      mine: live.current.mine[file] ?? '',
      theirs: conflict.theirs[file] ?? '',
    })
    return () => {
      compareView.current?.destroy()
      compareView.current = null
    }
  }, [comparing, mod, conflict])

  const takeTheirs = () => {
    const c = live.current.conflict
    const l = live.current.loaded
    if (!c || !l) return
    const next = { ...l, revision: c.revision, server: { ...c.theirs } }
    live.current.loaded = next
    setLoaded(next)
    setMine((cur) => {
      const rest = { ...cur }
      for (const f of c.files) delete rest[f]
      live.current.mine = rest
      return rest
    })
    for (const f of c.files) {
      const t = c.theirs[f] ?? ''
      editors.current.get(f)?.editor.setText(t)
      if (f.endsWith('.css')) engine()?.postTo(l.id, { type: 'css', file: f, text: t })
    }
    setParseNote({})
    setComparing(false)
    setConflict(null)
    live.current.conflict = null
  }

  const keepMine = () => {
    const c = live.current.conflict
    const l = live.current.loaded
    if (!c || !l) return
    const file = c.files[0]
    if (comparing && file && compareView.current) {
      const text = compareView.current.mine()
      editors.current.get(file)?.editor.setText(text)
      live.current.mine = { ...live.current.mine, [file]: text }
      setMine(live.current.mine)
    }
    // Start from what they saved; my text stays unsaved and goes on top of their revision.
    const next = { ...l, revision: c.revision, server: { ...c.theirs } }
    live.current.loaded = next
    setLoaded(next)
    setComparing(false)
    setConflict(null)
    live.current.conflict = null
    for (const f of c.files) void save(f)
  }

  // --- handle ----------------------------------------------------------------------------------

  useImperativeHandle(
    ref,
    () => ({
      open(id, at) {
        if (at) revealAt.current = at
        setOpen(true)
        const ready = at && live.current.loaded?.id === id && editors.current.get(at.file)
        if (ready && at) {
          // Already showing this object: jump now (setTab alone doesn't re-render when the tab is current).
          revealAt.current = null
          setTab(at.file)
          for (const [file, { el }] of editors.current) el.hidden = file !== at.file
          ready.editor.reveal(at.line)
        } else if (live.current.loaded?.id === id && at) setTab(at.file)
        else void switchTo(id)
      },
      toggle(id) {
        if (live.current.open) {
          void closePanel()
          return
        }
        if (!id) {
          notify('info', 'Select an object to see its files.')
          return
        }
        setOpen(true)
        void switchTo(id)
      },
      storeEvent(e) {
        const l = live.current.loaded
        if (!l) return
        if (e.type === 'objects.deleted' && e.ids.includes(l.id)) {
          setLoaded(null)
          setMine({})
          setConflict(null)
          setDeleted(l.id)
          setLoadError('This object was deleted.')
          return
        }
        if (e.type !== 'object.changed' || e.id !== l.id || e.revision <= l.revision) return
        void api.object(l.id).then((o) => {
          const cur = live.current.loaded
          if (!cur || cur.id !== l.id || o.manifest.revision <= cur.revision) return
          const touched = e.files.filter((f) => o.files[f] !== cur.server[f])
          const clash = touched.filter((f) => live.current.mine[f] !== undefined)
          if (clash.length) {
            setConflict({ files: clash, by: e.by, revision: o.manifest.revision, theirs: o.files })
            return
          }
          const next = { ...cur, revision: o.manifest.revision, server: o.files, assets: o.assets }
          live.current.loaded = next
          setLoaded(next)
          for (const f of touched) editors.current.get(f)?.editor.setText(o.files[f] ?? '')
        })
      },
      message(id, msg) {
        if (msg.type !== 'error' || live.current.loaded?.id !== id || !msg.line) return
        const file = (msg.file ?? '').split(/[?#]/)[0]?.split('/').pop() || 'index.html'
        setRuntime((cur) => {
          const list = cur[file] ?? []
          if (
            list.length >= 20 ||
            list.some((p) => p.line === msg.line && p.message === msg.message)
          )
            return cur
          return {
            ...cur,
            [file]: [...list, { line: msg.line ?? 1, message: msg.message, severity: 'error' }],
          }
        })
      },
    }),
    [closePanel, notify, switchTo],
  )

  // Ctrl+Shift+E closes it from inside the editor too (the app's listener skips .cm-editor).
  if (!open) return null

  // The object's name even before its files arrive (reading, failed, deleted).
  const shownId = loaded?.id ?? deleted ?? target
  const name = shownId ? (engine()?.nameOf(shownId) ?? shownId) : 'Files'
  // No tabs until the files are in: an "assets" tab alone over an error reads as an empty object.
  const tabs: FileTab[] = !loaded
    ? []
    : [
        ...files.map((f) => ({
          id: f,
          label: f,
          dirty: mine[f] !== undefined && mine[f] !== loaded?.server[f],
          problem: parseNote[f]
            ? `${f} ${parseNote[f]}: not saved`
            : saveError[f]
              ? `${f} isn't saved: ${saveError[f]}`
              : runtime[f]?.length
                ? `${runtime[f]?.length} runtime error${runtime[f]?.length === 1 ? '' : 's'}`
                : null,
        })),
        { id: ASSETS, label: 'assets' },
      ]
  const note = parseNote[tab]
  const banner = conflict ? (
    <FileBanner
      tone="warning"
      actions={
        <>
          <Button variant="secondary" onClick={takeTheirs}>
            Use theirs
          </Button>
          <Button variant="secondary" onClick={keepMine}>
            Keep mine
          </Button>
          {comparing ? null : (
            <Button variant="ghost" onClick={() => setComparing(true)}>
              Compare
            </Button>
          )}
        </>
      }
    >
      {byWho(conflict.by)} changed {conflict.files.join(', ')} while you were typing. Nothing has
      been overwritten.
      {comparing ? ' Left: theirs. Right: yours, editable.' : ''}
    </FileBanner>
  ) : note ? (
    <FileBanner tone="error">
      {tab} {note}, so it isn't saved. The object keeps the last good version until you fix it.
    </FileBanner>
  ) : Object.keys(saveError).length ? (
    <FileBanner
      tone="error"
      actions={
        <Button variant="secondary" onClick={() => void flushAll()}>
          Try again
        </Button>
      }
    >
      {Object.entries(saveError)
        .map(([f, m]) => `${f} isn't saved: ${m.replace(/\.$/, '')}`)
        .join('. ')}
      .
    </FileBanner>
  ) : null

  return (
    <>
      <FilePanel
        title={name}
        width={shownWidth}
        minWidth={MIN_W}
        maxWidth={maxW}
        onWidthChange={(w) => {
          setWidth(w)
          localStorage.setItem(WIDTH_KEY, String(w))
        }}
        tabs={tabs}
        tab={tab}
        onTabChange={setTab}
        onClose={() => void closePanel()}
        banner={banner}
      >
        {loadError ? (
          <div className={s.note} role="alert">
            <p>{loadError}</p>
            {deleted ? (
              <Button
                variant="secondary"
                onClick={() =>
                  void api
                    .restoreObjects([deleted])
                    .then(() => {
                      setDeleted(null)
                      return load(deleted)
                    })
                    .catch((e) => setLoadError(`Couldn't restore it: ${(e as Error).message}`))
                }
              >
                Restore object
              </Button>
            ) : target ? (
              <Button variant="secondary" onClick={() => void load(target)}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : !loaded || !mod ? (
          <p className={s.note} role="status">
            {loaded ? 'Loading the editor…' : 'Reading the files…'}
          </p>
        ) : null}
        <div
          ref={hostRef}
          className={s.host}
          hidden={tab === ASSETS || comparing}
          data-own-keys=""
        />
        {comparing ? <div ref={compareRef} className={s.host} data-own-keys="" /> : null}
        {tab === ASSETS && loaded ? <FileList items={loaded.assets} empty="No assets." /> : null}
      </FilePanel>
      <Dialog
        open={!!guard}
        onClose={() => setGuard(null)}
        title="Unsaved changes"
        description={`${
          [
            ...Object.entries(parseNote).map(([f, n]) => `${f} ${n}`),
            ...Object.entries(saveError).map(
              ([f, m]) => `${f} isn't saved: ${m.replace(/\.$/, '')}`,
            ),
            ...(conflict ? [`${byWho(conflict.by)} changed ${conflict.files.join(', ')}`] : []),
          ].join('; ') || `${Object.keys(mine).join(', ')} can't be saved yet`
        }.`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setGuard(null)}>
              Keep editing
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const next = guard?.next
                setGuard(null)
                setMine({})
                live.current.mine = {}
                setConflict(null)
                live.current.conflict = null
                if (next) void load(next)
                else setOpen(false)
              }}
            >
              {guard?.next ? 'Discard and switch' : 'Discard and close'}
            </Button>
          </>
        }
      />
    </>
  )
}
