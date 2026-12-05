import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  createEditor,
  type ElementNode,
  type LexicalEditor,
  SELECTION_CHANGE_COMMAND,
} from 'lexical'
import { describe, expect, it } from 'vitest'
import {
  $readLines,
  $selectionLink,
  $selectLinkAtCaret,
  $writeLines,
  cssOf,
  registerLinkEdges,
  registerRunStyles,
} from './lexical.ts'
import { linkFromInput } from './links.ts'
import { fromLines, type TextContent, toLines } from './runs.ts'

describe('linkFromInput (open-pencil links.ts)', () => {
  it('takes full links, and adds the scheme to a bare host or email', () => {
    expect(linkFromInput(' https://example.com/a ')).toBe('https://example.com/a')
    expect(linkFromInput('mailto:a@b.co')).toBe('mailto:a@b.co')
    expect(linkFromInput('example.com/x?y=1')).toBe('https://example.com/x?y=1')
    expect(linkFromInput('a@b.co')).toBe('mailto:a@b.co')
    expect(linkFromInput('')).toBeNull()
    expect(linkFromInput('   ')).toBeNull()
  })

  it('refuses anything that is not a web or email address', () => {
    for (const bad of ['javascript:alert(1)', 'hello', 'ftp://x.com', 'tel:+1', 'a b.com'])
      expect(linkFromInput(bad), bad).toBeUndefined()
  })
})

describe('links while typing (lexical.ts)', () => {
  const url = 'https://example.com'
  const setup = (content: TextContent) => {
    const editor = createEditor({
      namespace: 'test',
      onError: (e) => {
        throw e
      },
    })
    registerRunStyles(editor)
    registerLinkEdges(editor)
    editor.update(() => $writeLines(toLines(content)), { discrete: true })
    return editor
  }
  const read = (editor: LexicalEditor) => fromLines(editor.getEditorState().read($readLines))
  /** Caret at `offset` of the paragraph's text node `index`, as a click would leave it. */
  const caretAt = (editor: LexicalEditor, index: number, offset: number) =>
    editor.update(
      () => {
        const node = ($getRoot().getFirstChild() as ElementNode).getChildAtIndex(index)
        if (!$isTextNode(node)) throw new Error('no text')
        // Lexical's selectionchange handling gives a caret its node's style, then dispatches.
        node.select(offset, offset).setStyle(node.getStyle())
        editor.dispatchCommand(SELECTION_CHANGE_COMMAND, undefined)
      },
      { discrete: true },
    )
  const type = (editor: LexicalEditor, text: string) =>
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) selection.insertText(text)
      },
      { discrete: true },
    )
  const linked: TextContent = {
    characters: 'go here now',
    runs: [{ start: 3, length: 4, style: { link: url, decoration: 'underline' } }],
  }

  it('a link has its own CSS in the editing view, so its edges can be told apart', () => {
    expect(cssOf({ link: url })).toBe('--cs-link: 1')
    expect(cssOf({ link: url, weight: 700 })).toBe('font-weight: 700; --cs-link: 1')
    expect(cssOf({ weight: 700 })).toBe('font-weight: 700')
  })

  it('typing at the end of a link does not extend it', () => {
    const editor = setup(linked)
    caretAt(editor, 1, 4)
    type(editor, '!')
    expect(read(editor)).toEqual({ characters: 'go here! now', runs: linked.runs })
  })

  it('typing inside a link extends it', () => {
    const editor = setup(linked)
    caretAt(editor, 1, 2)
    type(editor, 'x')
    expect(read(editor).runs).toEqual([
      { start: 3, length: 5, style: { link: url, decoration: 'underline' } },
    ])
  })

  it('Ctrl+K with the caret inside a link selects the whole link', () => {
    const editor = setup({
      characters: 'go here now',
      runs: [
        { start: 3, length: 2, style: { link: url, weight: 700 } },
        { start: 5, length: 2, style: { link: url } },
      ],
    })
    caretAt(editor, 1, 1)
    let found: string | undefined
    editor.update(
      () => {
        found = $selectLinkAtCaret()
      },
      { discrete: true },
    )
    expect(found).toBe(url)
    const state = editor.getEditorState()
    expect(state.read(() => $getSelection()?.getTextContent())).toBe('here')
    expect(state.read($selectionLink)).toBe(url)
  })
})
