import type { Services } from '../state/app.ts'
import { type Align, type TextKey, textKeyChange } from '../text/textSteps.ts'
import { editorFor } from './inspector/edit.ts'
import { localFonts, primaryFamily, weightsOf } from './inspector/fonts.ts'
import type { Command } from './shortcuts.ts'
import { hasTextSelected } from './textToggles.ts'

/**
 * Figma's text keys on selected text layers, outside typing (text/textSteps.ts has the steps).
 * While typing, the text editor takes the same keys (text/textEdit.ts) and styles the selected
 * characters; paragraph keys (line height, align) come back here for the layer.
 */

const WHAT: Record<TextKey['kind'], string> = {
  size: 'font size',
  weight: 'font weight',
  lineHeight: 'line height',
  letterSpacing: 'letter spacing',
  align: 'text align',
}

/** The weights a layer's family has here (null = unknown: step through all nine). */
export const familyWeights = (family: string | undefined) =>
  family ? weightsOf(localFonts(), primaryFamily(family)) : null

/**
 * Presses wait for the one before to be applied, so each step starts from the last result (two
 * presses read in the same tick would both start from the old value; holding a key repeats).
 */
let chain: Promise<unknown> = Promise.resolve()

/** Apply a text key to every selected text layer (one undo step per press). */
export function applyTextKey(services: Services, key: TextKey): boolean {
  if (!hasTextSelected(services)) return false
  chain = chain
    .then(() =>
      editorFor(services).commit(
        (n) => textKeyChange(n, key, familyWeights(n.font?.family)),
        WHAT[key.kind],
      ),
    )
    .catch(() => {})
  return true
}

const command = (
  id: string,
  label: string,
  keys: string[],
  key: TextKey,
  keywords: string,
): Command => ({
  id: `text.${id}`,
  label,
  group: 'Edit',
  keys,
  // A modifier chord: also while a panel button has focus (typing fields never see it).
  scope: 'anywhere',
  keywords: `text type ${keywords}`,
  when: hasTextSelected,
  // No text layer selected: the key stays with the browser.
  run: ({ services }) => (services.textEdit.active ? false : applyTextKey(services, key)),
})

const ALIGN: [Align, string, string][] = [
  ['left', 'Align text left', 'KeyL'],
  ['center', 'Align text center', 'KeyT'],
  ['right', 'Align text right', 'KeyR'],
  ['justify', 'Justify text', 'KeyJ'],
]

/** Registry entries (shortcuts.ts), in the order the cheat sheet lists them. */
export const TEXT_KEY_COMMANDS: readonly Command[] = [
  command(
    'size.up',
    'Increase font size',
    ['Mod+Shift+Period'],
    { kind: 'size', delta: 1 },
    'bigger larger grow',
  ),
  command(
    'size.down',
    'Decrease font size',
    ['Mod+Shift+Comma'],
    { kind: 'size', delta: -1 },
    'smaller shrink',
  ),
  command(
    'weight.up',
    'Increase font weight',
    ['Mod+Alt+Shift+Period', 'Mod+Alt+Period'],
    { kind: 'weight', dir: 1 },
    'bolder heavier',
  ),
  command(
    'weight.down',
    'Decrease font weight',
    ['Mod+Alt+Shift+Comma', 'Mod+Alt+Comma'],
    { kind: 'weight', dir: -1 },
    'lighter thinner',
  ),
  command(
    'lineHeight.up',
    'Increase line height',
    ['Alt+Shift+Period'],
    { kind: 'lineHeight', dir: 1 },
    'leading',
  ),
  command(
    'lineHeight.down',
    'Decrease line height',
    ['Alt+Shift+Comma'],
    { kind: 'lineHeight', dir: -1 },
    'leading',
  ),
  command(
    'letterSpacing.up',
    'Increase letter spacing',
    ['Alt+Period'],
    { kind: 'letterSpacing', dir: 1 },
    'tracking',
  ),
  command(
    'letterSpacing.down',
    'Decrease letter spacing',
    ['Alt+Comma'],
    { kind: 'letterSpacing', dir: -1 },
    'tracking',
  ),
  ...ALIGN.map(([value, label, code]) =>
    command(
      `align.${value}`,
      label,
      [`Mod+Alt+${code}`],
      { kind: 'align', value },
      'paragraph alignment',
    ),
  ),
]
