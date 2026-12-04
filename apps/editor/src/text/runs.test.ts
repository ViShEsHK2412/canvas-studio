import { $getRoot, $isTextNode, createEditor, type ElementNode } from 'lexical'
import { describe, expect, it } from 'vitest'
import { $readLines, $writeLines } from './lexical.ts'
import {
  fromLines,
  planCommit,
  sameText,
  sanitizePaste,
  type TextContent,
  toLines,
} from './runs.ts'

const bold = { fontWeight: 700 }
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
        { start: 3, length: 2, style: bold },
        { start: 6, length: 5, style: bold },
      ],
    }
    expect(fromLines(toLines(content))).toEqual(content)
  })

  it('normalises: unsorted, overlapping (later wins), out of range, empty styles', () => {
    const content: TextContent = {
      characters: 'abcdef',
      runs: [
        { start: 4, length: 99, style: red },
        { start: 0, length: 3, style: bold },
        { start: 2, length: 2, style: { fontWeight: 400 } },
        { start: 0, length: 6, style: {} },
      ],
    }
    expect(fromLines(toLines(content))).toEqual({
      characters: 'abcdef',
      runs: [
        { start: 0, length: 2, style: bold },
        { start: 2, length: 2, style: { fontWeight: 400 } },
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
          { text: 'cd', style: { fontWeight: 700 } },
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
