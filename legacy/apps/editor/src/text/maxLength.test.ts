import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  createEditor,
} from 'lexical'
import { describe, expect, it } from 'vitest'
import { registerMaxLength } from './textEdit.ts'

// Break 2f M2: typing past the schema's 100,000 characters made the save fail and lost the session.
describe('text length limit while typing (Lexical MaxLengthPlugin)', () => {
  const setup = (start: string, max: number) => {
    const editor = createEditor({
      namespace: 't',
      onError: (e) => {
        throw e
      },
    })
    registerHistory(editor, createEmptyHistoryState(), 300)
    registerMaxLength(editor, max)
    editor.update(
      () => {
        const p = $createParagraphNode()
        const text = $createTextNode(start)
        p.append(text)
        $getRoot().append(p)
        text.select(start.length, start.length)
      },
      { discrete: true },
    )
    const type = (chars: string) =>
      editor.update(
        () => {
          const selection = $getSelection()
          if ($isRangeSelection(selection)) selection.insertText(chars)
        },
        { discrete: true },
      )
    const read = () => editor.getEditorState().read(() => $getRoot().getTextContent())
    return { type, read }
  }

  it('keeps what fits and drops what was typed past the limit', () => {
    const { type, read } = setup('x'.repeat(95), 100)
    // Typed one key at a time.
    for (const key of 'abcdefghij') type(key)
    expect(read()).toBe(`${'x'.repeat(95)}abcde`)
    // Full: more typing changes nothing.
    type('z')
    expect(read()).toBe(`${'x'.repeat(95)}abcde`)
    // Several characters at once (an IME commit) that don't fit are dropped as a whole (Lexical
    // reverts the text node to its last state).
    const two = setup('x'.repeat(98), 100)
    two.type('abc')
    expect(two.read()).toBe('x'.repeat(98))
  })

  it('leaves typing under the limit alone', () => {
    const { type, read } = setup('Hello', 100)
    type(' world')
    expect(read()).toBe('Hello world')
  })
})
