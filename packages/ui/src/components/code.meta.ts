import type { ComponentMeta } from '../meta.ts'

export const tagMeta = {
  component: 'Tag',
  whenNotToUse: [
    {
      when: 'Words a person reads as a sentence or a label',
      why: 'Tags are mono and cut off; they are for names of code things (selectors, elements, sizes).',
      instead: 'text-label text',
    },
  ],
  limits: { maxLabelChars: 40 },
  example: '<Tag>h1.title</Tag>',
} satisfies ComponentMeta

export const cssRuleBlockMeta = {
  component: 'CssRuleBlock',
  whenNotToUse: [
    {
      when: 'Showing a whole stylesheet or another file',
      why: 'The block holds only the rules that match one picked element; a file needs scrolling, search and tabs.',
      instead: 'the files panel (plan 11, second tier)',
    },
    {
      when: 'Code that is not CSS rules (JS, HTML, a shell command)',
      why: 'It parses `property: value;` lines and strikes overridden declarations.',
      instead: '<pre><code> with the code-* roles',
    },
  ],
  aliases: ['CSS popup', 'code block', 'inspector'],
  // Editing one rule of several: mark rules from .css files `editable`, pass `editIndex` and
  // `onEditRule`, and remount with a new key when it changes. Other editable rules then show a text
  // cursor (no hover fill, no tooltip) and take Enter from the keyboard. `hintElement` (the runtime's
  // element facts) tags property hints that can't affect it; `hintNames` (namesFrom the object's
  // sheets) offers its own keyframes, grid areas, containers, fonts and var(--…). `onOnlyThis` adds a line
  // just above the block (outside it) when the edited rule is shared ("Also changes N other elements." and an
  // Only this one button); the host appends a rule for this element alone, keeping the rule's state,
  // and moves the editor to it.
  example:
    '<CssRuleBlock key={editKey} label="CSS of a.card__cta" rules={rules} editIndex={i} onEditRule={setI} hintElement={picked.facts} hintNames={namesFrom(sheets)} onValueChange={preview} onValueCommit={save} />',
} satisfies ComponentMeta

export const funnelMeta = {
  component: 'Funnel',
  whenNotToUse: [
    {
      when: 'Connecting two objects as data (a flow, an arrow the user drew)',
      why: 'Funnel is a decorative join between a picked element and its CSS block, hidden from screen readers.',
      instead: 'a canvas object',
    },
  ],
  aliases: ['leader', 'wire', 'join'],
  example: '<Funnel from={elementRect} to={blockRect} />',
} satisfies ComponentMeta

export const inlineRulerMeta = {
  component: 'InlineRuler',
  whenNotToUse: [
    {
      when: 'A value set from a panel row, with a label and a track',
      why: 'InlineRuler only exists while a number inside a CSS line is being dragged; it has no label column or focus of its own.',
      instead: '<SliderRow>',
    },
    {
      when: 'Showing a range or a measurement that nobody is dragging',
      why: 'The needle and blue pill say "you are moving this now"; at rest they read as a stuck drag.',
      instead: 'the value as code (CssRuleBlock) or <Tag>',
    },
  ],
  aliases: ['ruler', 'scrub ruler', 'in-line ruler'],
  example: '<InlineRuler label="padding inline" value={16} unit="px" min={0} max={48} step={1} />',
} satisfies ComponentMeta
