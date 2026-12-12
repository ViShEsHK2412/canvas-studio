import type { CanvasNode } from '@canvas/schema'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  createEditor,
  type ElementNode,
  type LexicalEditor,
} from 'lexical'
import { describe, expect, it } from 'vitest'
import { COMMANDS, matchShortcut } from '../ui/shortcuts.ts'
import {
  $backspaceAtItemStart,
  $enterOnEmptyItem,
  $indentList,
  $insertParagraphKeepingList,
  $readLines,
  $readParagraphs,
  $selectionList,
  $toggleList,
  $writeLines,
  registerRunStyles,
} from './lexical.ts'
import {
  changeLevel,
  emptyItemEnter,
  listSetChange,
  listToggleChange,
  paragraphsOf,
  toggleList,
  withListType,
} from './lists.ts'
import { fromLines, type TextContent, toLines } from './runs.ts'

describe('list rules (open-pencil paragraphs.ts)', () => {
  it('toggling: all of that kind become plain, otherwise all take it', () => {
    expect(toggleList([{}, { list: 'number' }], 'bullet')).toEqual([
      { list: 'bullet' },
      { list: 'bullet' },
    ])
    expect(toggleList([{ list: 'bullet' }, { list: 'bullet', level: 2 }], 'bullet')).toEqual([
      {},
      {},
    ])
    // A list item keeps its level when it changes kind.
    expect(withListType({ list: 'number', level: 3 }, 'bullet')).toEqual({
      list: 'bullet',
      level: 3,
    })
  })

  it('levels step within 1..5, for list items only', () => {
    expect(changeLevel({ list: 'bullet' }, 1)).toEqual({ list: 'bullet', level: 2 })
    expect(changeLevel({ list: 'bullet', level: 5 }, 1)).toEqual({ list: 'bullet', level: 5 })
    expect(changeLevel({ list: 'bullet', level: 2 }, -1)).toEqual({ list: 'bullet' })
    expect(changeLevel({ list: 'bullet' }, -1)).toEqual({ list: 'bullet' })
    expect(changeLevel({}, 1)).toEqual({})
  })

  it('Enter on an empty item: out one level, then out of the list', () => {
    expect(emptyItemEnter({ list: 'number', level: 2 })).toEqual({ list: 'number' })
    expect(emptyItemEnter({ list: 'number' })).toEqual({})
    expect(emptyItemEnter({})).toBeNull()
  })

  it('selected layers: decided over every paragraph of every layer, applied to all', () => {
    const text = (characters: string, paragraphs?: TextContent['paragraphs']): CanvasNode => ({
      id: characters,
      type: 'text',
      name: 'T',
      parentId: 'f',
      children: [],
      text: {
        characters,
        runs: [{ start: 0, length: 1, style: { weight: 700 } }],
        ...(paragraphs ? { paragraphs } : {}),
      },
    })
    const a = text('a\nb', [{ list: 'bullet' }, { list: 'bullet' }])
    const b = text('c')
    const on = listToggleChange([a, b], 'bullet')
    expect(on?.(b)).toEqual({
      set: {
        text: {
          characters: 'c',
          runs: [{ start: 0, length: 1, style: { weight: 700 } }],
          paragraphs: [{ list: 'bullet' }],
        },
      },
    })
    const off = listToggleChange([a], 'bullet')
    expect(off?.(a)).toEqual({
      set: {
        text: { characters: 'a\nb', runs: [{ start: 0, length: 1, style: { weight: 700 } }] },
      },
    })
    expect(listToggleChange([], 'bullet')).toBeNull()
    expect(listSetChange('number')(b)).toMatchObject({
      set: { text: { paragraphs: [{ list: 'number' }] } },
    })
    expect(paragraphsOf(a.text)).toEqual([{ list: 'bullet' }, { list: 'bullet' }])
  })
})

describe('list shortcuts', () => {
  const press = (code: string) =>
    matchShortcut({
      code,
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
      repeat: false,
      target: null,
    })

  it('Ctrl+Shift+8 / 7 are the list toggles; Ctrl+K stays the command palette', () => {
    expect(press('Digit8')).toBe('text.list.bullet')
    expect(press('Digit7')).toBe('text.list.number')
    expect(
      matchShortcut({
        code: 'KeyK',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        repeat: false,
        target: null,
      }),
    ).toBe('palette')
  })

  it('no two commands share a key', () => {
    const seen = new Map<string, string>()
    for (const c of COMMANDS) {
      if (c.external) continue
      for (const k of c.keys) {
        expect(seen.get(k), `${k}: ${c.id} and ${seen.get(k)}`).toBeUndefined()
        seen.set(k, c.id)
      }
    }
  })
})

describe('lists while typing (lexical.ts)', () => {
  const setup = (content: TextContent) => {
    const editor = createEditor({
      namespace: 'test',
      onError: (e) => {
        throw e
      },
    })
    registerRunStyles(editor)
    editor.update(() => $writeLines(toLines(content), content.paragraphs), { discrete: true })
    return editor
  }
  const read = (editor: LexicalEditor) =>
    editor.getEditorState().read(() => fromLines($readLines(), $readParagraphs()))
  const caret = (editor: LexicalEditor, block: number, offset: number) =>
    editor.update(
      () => {
        const p = $getRoot().getChildAtIndex(block) as ElementNode
        const node = p.getFirstChild()
        if ($isTextNode(node)) node.select(offset, offset)
        else p.select(0, 0)
      },
      { discrete: true },
    )
  const run = <T>(editor: LexicalEditor, fn: () => T): T => {
    let out: T | undefined
    editor.update(
      () => {
        out = fn()
      },
      { discrete: true },
    )
    return out as T
  }
  const list: TextContent = {
    characters: 'one\ntwo',
    runs: [],
    paragraphs: [{ list: 'bullet' }, { list: 'bullet', level: 2 }],
  }

  it('loads and reads back the list state, runs untouched', () => {
    const withRuns = { ...list, runs: [{ start: 0, length: 3, style: { weight: 700 } }] }
    expect(read(setup(withRuns))).toEqual(withRuns)
  })

  it('Enter in an item continues the list at the same level', () => {
    const editor = setup(list)
    caret(editor, 1, 3)
    run(editor, $insertParagraphKeepingList)
    run(editor, () => {
      const s = $getSelection()
      if ($isRangeSelection(s)) s.insertText('three')
    })
    expect(read(editor)).toEqual({
      characters: 'one\ntwo\nthree',
      runs: [],
      paragraphs: [{ list: 'bullet' }, { list: 'bullet', level: 2 }, { list: 'bullet', level: 2 }],
    })
  })

  it('Enter splitting an item gives both halves its style', () => {
    const editor = setup({ characters: 'onetwo', runs: [], paragraphs: [{ list: 'number' }] })
    caret(editor, 0, 3)
    run(editor, $insertParagraphKeepingList)
    expect(read(editor).paragraphs).toEqual([{ list: 'number' }, { list: 'number' }])
  })

  it('Enter on an empty item steps out instead of adding a paragraph', () => {
    const editor = setup({
      characters: 'one\n',
      runs: [],
      paragraphs: [{ list: 'bullet' }, { list: 'bullet', level: 2 }],
    })
    caret(editor, 1, 0)
    expect(run(editor, $enterOnEmptyItem)).toBe(true)
    expect(read(editor).paragraphs).toEqual([{ list: 'bullet' }, { list: 'bullet' }])
    expect(run(editor, $enterOnEmptyItem)).toBe(true)
    expect(read(editor)).toEqual({
      characters: 'one\n',
      runs: [],
      paragraphs: [{ list: 'bullet' }],
    })
    // A plain empty paragraph: Enter adds a paragraph as usual.
    expect(run(editor, $enterOnEmptyItem)).toBe(false)
  })

  it('Backspace at the start of an item removes the marker and keeps the text', () => {
    const editor = setup(list)
    caret(editor, 1, 0)
    expect(run(editor, $backspaceAtItemStart)).toBe(true)
    expect(read(editor)).toEqual({
      characters: 'one\ntwo',
      runs: [],
      paragraphs: [{ list: 'bullet' }],
    })
    // Now plain: Backspace is left to the editor (it joins the paragraphs).
    expect(run(editor, $backspaceAtItemStart)).toBe(false)
    caret(editor, 0, 2)
    expect(run(editor, $backspaceAtItemStart)).toBe(false)
  })

  it('Tab nests list items and Shift+Tab unnests them; outside a list it does nothing', () => {
    const editor = setup(list)
    caret(editor, 0, 1)
    expect(run(editor, () => $indentList(1))).toBe(true)
    expect(read(editor).paragraphs).toEqual([
      { list: 'bullet', level: 2 },
      { list: 'bullet', level: 2 },
    ])
    const plain = setup({ characters: 'x', runs: [] })
    caret(plain, 0, 1)
    expect(run(plain, () => $indentList(1))).toBe(false)
  })

  it('Ctrl+Shift+8 toggles the paragraphs the selection touches', () => {
    const editor = setup({ characters: 'a\nb\nc', runs: [] })
    // From the middle of "a" to the start of "c": c is not reached.
    run(editor, () => {
      const root = $getRoot()
      const a = (root.getChildAtIndex(0) as ElementNode).getFirstChild()
      const c = (root.getChildAtIndex(2) as ElementNode).getFirstChild()
      if ($isTextNode(a) && $isTextNode(c)) {
        const s = a.select(0, 0)
        s.focus.set(c.getKey(), 0, 'text')
      }
    })
    run(editor, () => $toggleList('bullet'))
    expect(read(editor).paragraphs).toEqual([{ list: 'bullet' }, { list: 'bullet' }])
    expect(editor.getEditorState().read($selectionList)).toEqual({ list: 'bullet', any: true })
    run(editor, () => $toggleList('bullet'))
    expect(read(editor)).toEqual({ characters: 'a\nb\nc', runs: [] })
  })
})
