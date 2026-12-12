import { $getRoot, $isTextNode, createEditor, type ElementNode } from 'lexical'
import { describe, expect, it } from 'vitest'
import {
  $patchSelection,
  $readLines,
  $selectionStyles,
  $writeLines,
  registerRunStyles,
} from './lexical.ts'
import {
  foldRuns,
  fromLines,
  nameFromText,
  patchStyle,
  planCommit,
  sameText,
  sanitizePaste,
  styleRange,
  stylesInRange,
  type TextContent,
  toggledWeight,
  toLines,
} from './runs.ts'

const bold = { weight: 700 }
const red = { color: '#f00' }

describe('runs ⇄ lines', () => {
  it('plain text: one segment per line, empty lines kept', () => {
    expect(toLines({ characters: 'ab\n\ncd\n', runs: [] })).toEqual([
      [{ text: 'ab', style: null }],
      [],
      [{ text: 'cd', style: null }],
      [],
    ])
    expect(toLines(undefined)).toEqual([[]])
  })

  it('splits styled runs at line breaks and gaps', () => {
    const content: TextContent = {
      characters: 'Hello\nWorld',
      runs: [{ start: 3, length: 5, style: bold }],
    }
    expect(toLines(content)).toEqual([
      [
        { text: 'Hel', style: null },
        { text: 'lo', style: bold },
      ],
      [
        { text: 'Wo', style: bold },
        { text: 'rld', style: null },
      ],
    ])
  })

  it('round-trips exactly, with typed values (numbers stay numbers)', () => {
    const content: TextContent = {
      characters: 'Hello\nWorld',
      runs: [
        { start: 0, length: 2, style: red },
        // One run may cover the '\n' between lines.
        { start: 3, length: 8, style: bold },
      ],
    }
    expect(fromLines(toLines(content))).toEqual(content)
  })

  it('merges equal styles across line breaks, so 12,000 styled lines stay one run (2g M3)', () => {
    const lines = Array.from({ length: 12_000 }, (_, i) => `line ${i}`)
    const characters = lines.join('\n')
    const styled = styleRange({ characters, runs: [] }, 1, characters.length, { color: '#f00' })
    expect(styled.runs).toEqual([{ start: 1, length: characters.length - 1, style: red }])
    // Empty lines between styled lines don't split the run; unstyled text does.
    expect(
      fromLines([[{ text: 'a', style: bold }], [], [{ text: 'b', style: bold }]]).runs,
    ).toEqual([{ start: 0, length: 4, style: bold }])
    expect(
      fromLines([
        [{ text: 'a', style: bold }],
        [
          { text: 'x', style: null },
          { text: 'b', style: bold },
        ],
      ]).runs,
    ).toEqual([
      { start: 0, length: 1, style: bold },
      { start: 3, length: 1, style: bold },
    ])
  })

  it('normalises: unsorted, overlapping (later wins), out of range, empty styles', () => {
    const content: TextContent = {
      characters: 'abcdef',
      runs: [
        { start: 4, length: 99, style: red },
        { start: 0, length: 3, style: bold },
        { start: 2, length: 2, style: { weight: 400 } },
        { start: 0, length: 6, style: {} },
      ],
    }
    expect(fromLines(toLines(content))).toEqual({
      characters: 'abcdef',
      runs: [
        { start: 0, length: 2, style: bold },
        { start: 2, length: 2, style: { weight: 400 } },
        { start: 4, length: 2, style: red },
      ],
    })
  })

  it('never splits a surrogate pair', () => {
    const lines = toLines({ characters: 'a😀b', runs: [{ start: 0, length: 2, style: bold }] })
    expect(lines[0]?.map((s) => s.text)).toEqual(['a😀', 'b'])
  })

  it('merges adjacent equal styles and drops empty segments', () => {
    expect(
      fromLines([
        [
          { text: 'ab', style: bold },
          { text: '', style: red },
          { text: 'cd', style: { weight: 700 } },
        ],
      ]),
    ).toEqual({ characters: 'abcd', runs: [{ start: 0, length: 4, style: bold }] })
  })

  it('sameText ignores equivalent run encodings', () => {
    expect(
      sameText(
        { characters: 'ab', runs: [{ start: 0, length: 2, style: bold }] },
        {
          characters: 'ab',
          runs: [
            { start: 0, length: 1, style: bold },
            { start: 1, length: 1, style: bold },
          ],
        },
      ),
    ).toBe(true)
    expect(sameText({ characters: 'ab', runs: [] }, { characters: 'ab ', runs: [] })).toBe(false)
  })
})

describe('Lexical state', () => {
  const roundTrip = (content: TextContent): TextContent => {
    const editor = createEditor({
      namespace: 'test',
      onError: (e) => {
        throw e
      },
    })
    editor.update(() => $writeLines(toLines(content)), { discrete: true })
    return fromLines(editor.getEditorState().read($readLines))
  }

  it('writes and reads back characters and runs', () => {
    const content: TextContent = {
      characters: 'One\ntwo three\n\n',
      runs: [
        { start: 0, length: 3, style: bold },
        { start: 8, length: 5, style: red },
      ],
    }
    expect(roundTrip(content)).toEqual(content)
    expect(roundTrip({ characters: '', runs: [] })).toEqual({ characters: '', runs: [] })
  })

  it('keeps run styles when text is typed inside a run', () => {
    const editor = createEditor({
      namespace: 'test',
      onError: (e) => {
        throw e
      },
    })
    editor.update(
      () =>
        $writeLines(toLines({ characters: 'abcd', runs: [{ start: 1, length: 2, style: bold }] })),
      { discrete: true },
    )
    editor.update(
      () => {
        const styled = ($getRoot().getFirstChild() as ElementNode).getChildAtIndex(1)
        if (!$isTextNode(styled)) throw new Error('no styled node')
        styled.select(1, 1).insertText('XY')
      },
      { discrete: true },
    )
    expect(fromLines(editor.getEditorState().read($readLines))).toEqual({
      characters: 'abXYcd',
      runs: [{ start: 1, length: 4, style: bold }],
    })
  })
})

describe('sanitizePaste', () => {
  it('normalises newlines and strips control and bidi characters', () => {
    expect(sanitizePaste('a\r\nb\rc\u2028d')).toBe('a\nb\nc\nd')
    expect(sanitizePaste('x\u0000y\u0007z\tw')).toBe('xyz\tw')
    expect(sanitizePaste('safe\u202Eevil\u2066')).toBe('safeevil')
    expect(sanitizePaste('\uFEFFhi')).toBe('hi')
  })
})

describe('planCommit', () => {
  const t = (characters: string): TextContent => ({ characters, runs: [] })
  it('saves only real changes; empty text deletes the layer', () => {
    expect(planCommit(t('a'), t('a'), false)).toBe('none')
    expect(planCommit(t('a'), t('ab'), false)).toBe('update')
    expect(planCommit(t('a'), t(''), false)).toBe('delete')
    expect(planCommit(t(''), t(''), false)).toBe('delete')
  })
  it('writes the user text back after a change from elsewhere', () => {
    expect(planCommit(t('a'), t('a'), true)).toBe('update')
  })
})

describe('per-range styling (Figma: panel edits apply to the selected characters)', () => {
  const t = (characters: string, runs: TextContent['runs'] = []): TextContent => ({
    characters,
    runs,
  })

  it('patchStyle sets, clears, and drops what the node already shows', () => {
    expect(patchStyle(null, { weight: 700 })).toEqual({ weight: 700 })
    expect(patchStyle({ weight: 700 }, { weight: undefined })).toBeNull()
    // The node is 24px: a run of 24px is no run.
    expect(patchStyle(null, { size: 24 }, { size: 24 })).toBeNull()
    // Regular, upright and undecorated are defaults even when the node leaves them out.
    expect(patchStyle({ weight: 700, italic: true }, { weight: 400, italic: false })).toBeNull()
    expect(patchStyle({ size: 12 }, { color: '#f00' }, { color: '#000' })).toEqual({
      size: 12,
      color: '#f00',
    })
  })

  it('styleRange splits runs at the range ends and merges equal neighbours', () => {
    expect(styleRange(t('Hello world'), 6, 11, { weight: 700 })).toEqual(
      t('Hello world', [{ start: 6, length: 5, style: { weight: 700 } }]),
    )
    // Inside an existing run: three pieces, the middle one gets both.
    const red = t('abcdef', [{ start: 0, length: 6, style: { color: '#f00' } }])
    expect(styleRange(red, 2, 4, { weight: 700 })).toEqual(
      t('abcdef', [
        { start: 0, length: 2, style: { color: '#f00' } },
        { start: 2, length: 2, style: { color: '#f00', weight: 700 } },
        { start: 4, length: 2, style: { color: '#f00' } },
      ]),
    )
    // Undoing it merges back into one run.
    const split = styleRange(red, 2, 4, { weight: 700 })
    expect(styleRange(split, 2, 4, { weight: undefined })).toEqual(red)
    // Across lines; backwards ranges work; an empty range changes nothing.
    expect(styleRange(t('ab\ncd'), 4, 1, { italic: true })).toEqual(
      t('ab\ncd', [{ start: 1, length: 3, style: { italic: true } }]),
    )
    expect(styleRange(t('abc'), 1, 1, { italic: true })).toEqual(t('abc'))
  })

  it('styleRange applies relative edits per run', () => {
    const mixed = t('aabb', [
      { start: 0, length: 2, style: { size: 10 } },
      { start: 2, length: 2, style: { size: 20 } },
    ])
    expect(styleRange(mixed, 0, 4, (s) => ({ size: ((s?.size as number) ?? 16) * 2 }))).toEqual(
      t('aabb', [
        { start: 0, length: 2, style: { size: 20 } },
        { start: 2, length: 2, style: { size: 40 } },
      ]),
    )
  })

  it('stylesInRange lists distinct styles (several = Mixed); a caret takes the style before it', () => {
    const c = t('aabbcc', [{ start: 2, length: 2, style: { weight: 700 } }])
    expect(stylesInRange(c, 0, 2)).toEqual([null])
    expect(stylesInRange(c, 1, 3)).toEqual([null, { weight: 700 }])
    expect(stylesInRange(c, 2, 4)).toEqual([{ weight: 700 }])
    expect(stylesInRange(c, 3, 3)).toEqual([{ weight: 700 }])
    expect(stylesInRange(c, 0, 0)).toEqual([null])
  })

  it('foldRuns moves what every character shares into the font', () => {
    const all = t('ab\ncd', [
      { start: 0, length: 2, style: { weight: 700, color: '#f00' } },
      { start: 3, length: 2, style: { weight: 700 } },
    ])
    expect(foldRuns(all, { size: 12 })).toEqual({
      text: t('ab\ncd', [{ start: 0, length: 2, style: { color: '#f00' } }]),
      font: { size: 12, weight: 700 },
    })
    // Not all characters: stays a run.
    const part = t('abc', [{ start: 0, length: 2, style: { italic: true } }])
    expect(foldRuns(part, {})).toEqual({ text: part, font: {} })
    // Back to regular over everything: the font loses its weight.
    expect(
      foldRuns(t('ab', [{ start: 0, length: 2, style: { weight: 400 } }]), { weight: 700 }),
    ).toEqual({
      text: t('ab'),
      font: {},
    })
  })

  it('toggledWeight: bold unless all bold', () => {
    expect(toggledWeight([400, 700])).toBe(700)
    expect(toggledWeight([700, 800])).toBe(400)
  })

  it('nameFromText: one line, safe, at most 200 characters', () => {
    expect(nameFromText(t('  Hello\n\tworld  '))).toBe('Hello world')
    expect(nameFromText('\u202Eevil')).toBe('evil')
    expect(nameFromText('   ')).toBe('')
    expect(nameFromText('😀'.repeat(150)).length).toBe(200)
  })
})

describe('Lexical: styling the selection', () => {
  const setup = (content: TextContent) => {
    const editor = createEditor({
      namespace: 'test',
      onError: (e) => {
        throw e
      },
    })
    registerRunStyles(editor)
    editor.update(() => $writeLines(toLines(content)), { discrete: true })
    return editor
  }
  const read = (editor: ReturnType<typeof setup>) =>
    fromLines(editor.getEditorState().read($readLines))

  it('patches only the selected characters and reports Mixed over them', () => {
    const editor = setup({ characters: 'Hello world', runs: [] })
    editor.update(
      () => {
        const node = ($getRoot().getFirstChild() as ElementNode).getFirstChild()
        if (!$isTextNode(node)) throw new Error('no text')
        node.select(6, 11)
        $patchSelection(() => ({ weight: 700 }), {})
      },
      { discrete: true },
    )
    expect(read(editor)).toEqual({
      characters: 'Hello world',
      runs: [{ start: 6, length: 5, style: { weight: 700 } }],
    })
    // The styled span carries the CSS the frame renders.
    const css = editor
      .getEditorState()
      .read(() =>
        ($getRoot().getFirstChild() as ElementNode)
          .getChildren()
          .map((n) => ($isTextNode(n) ? n.getStyle() : '')),
      )
    expect(css).toEqual(['', 'font-weight: 700'])
    editor.update(
      () => {
        const p = $getRoot().getFirstChild() as ElementNode
        const first = p.getFirstChild()
        const last = p.getLastChild()
        if (!$isTextNode(first) || !$isTextNode(last)) throw new Error('no text')
        first.select(4, 4).focus.set(last.getKey(), 2, 'text')
      },
      { discrete: true },
    )
    expect(editor.getEditorState().read(() => $selectionStyles())).toEqual([null, { weight: 700 }])
    expect(editor.getEditorState().read(() => $selectionStyles(true))).toEqual([
      null,
      { weight: 700 },
    ])
  })

  it('with all, styles every character (a caret-only edit)', () => {
    const editor = setup({
      characters: 'ab\ncd',
      runs: [{ start: 0, length: 1, style: { size: 30 } }],
    })
    editor.update(() => $patchSelection(() => ({ italic: true }), {}, true), { discrete: true })
    expect(read(editor)).toEqual({
      characters: 'ab\ncd',
      runs: [
        { start: 0, length: 1, style: { size: 30, italic: true } },
        { start: 1, length: 4, style: { italic: true } },
      ],
    })
  })
})
