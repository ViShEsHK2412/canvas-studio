import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  createEditor,
  type ElementNode,
} from 'lexical'
import { describe, expect, it } from 'vitest'
import {
  $caretStyle,
  $readLines,
  $setCaretStyle,
  $writeLines,
  registerRunStyles,
} from './lexical.ts'
import { formatPatch, fromLines, patchStyle, type TextContent, toLines } from './runs.ts'

// Break 2g L6: Figma applies Ctrl+B / I / U with only a caret to the characters typed next.
describe('style at a caret', () => {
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
  const caretAt = (editor: ReturnType<typeof setup>, offset: number) =>
    editor.update(
      () => {
        const node = ($getRoot().getFirstChild() as ElementNode).getFirstChild()
        if (!$isTextNode(node)) throw new Error('no text')
        node.select(offset, offset)
      },
      { discrete: true },
    )
  const type = (editor: ReturnType<typeof setup>, text: string) =>
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) selection.insertText(text)
      },
      { discrete: true },
    )

  it('bolds only what is typed next, and leaves the existing text alone', () => {
    const editor = setup({ characters: 'Hello', runs: [] })
    caretAt(editor, 5)
    const caret = editor.getEditorState().read(() => $caretStyle(editor))
    expect(caret).toBeNull()
    const next = patchStyle(caret ?? null, formatPatch('bold', [caret ?? null]), {})
    editor.update(() => void $setCaretStyle(editor, next), { discrete: true })
    expect(editor.getEditorState().read(() => $caretStyle(editor))).toEqual({ weight: 700 })
    type(editor, ' world')
    expect(read(editor)).toEqual({
      characters: 'Hello world',
      runs: [{ start: 5, length: 6, style: { weight: 700 } }],
    })
  })

  it('toggles off inside a bold run, so the next characters are regular', () => {
    const editor = setup({
      characters: 'Bold',
      runs: [{ start: 0, length: 4, style: { weight: 700 } }],
    })
    caretAt(editor, 4)
    const caret = editor.getEditorState().read(() => $caretStyle(editor)) ?? null
    expect(caret).toEqual({ weight: 700 })
    const next = patchStyle(caret, formatPatch('bold', [caret]), {})
    expect(next).toBeNull()
    editor.update(() => void $setCaretStyle(editor, next), { discrete: true })
    type(editor, '!')
    expect(read(editor)).toEqual({
      characters: 'Bold!',
      runs: [{ start: 0, length: 4, style: { weight: 700 } }],
    })
  })

  it('formatPatch toggles on unless every range already has it', () => {
    expect(formatPatch('bold', [null, { weight: 700 }])).toEqual({ weight: 700 })
    expect(formatPatch('bold', [{ weight: 700 }], {})).toEqual({ weight: 400 })
    expect(formatPatch('bold', [null], { weight: 700 })).toEqual({ weight: 400 })
    expect(formatPatch('italic', [{ italic: true }])).toEqual({ italic: false })
    expect(formatPatch('underline', [null])).toEqual({ decoration: 'underline' })
    expect(formatPatch('strike', [{ decoration: 'strike' }])).toEqual({ decoration: 'none' })
  })
})
