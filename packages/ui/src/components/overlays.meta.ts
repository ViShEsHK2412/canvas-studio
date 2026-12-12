import type { ComponentMeta } from '../meta.ts'

export const dialogMeta = {
  component: 'Dialog',
  whenNotToUse: [
    {
      when: 'Confirming an action that can be undone',
      why: 'A dialog interrupts; an undo after the fact costs nothing.',
      instead: 'Do it, then a toast with Undo',
    },
  ],
  limits: { maxPerView: { prop: 'open', value: 'true', max: 1 } },
  example: '<Dialog open title="Keep your changes?" onClose={close} actions={…} />',
} satisfies ComponentMeta

export const popoverMeta = {
  component: 'Popover',
  whenNotToUse: [
    {
      when: 'Only a hint for an icon',
      why: 'A popover takes a click; a hint should appear on hover and focus.',
      instead: 'IconButton label (its tooltip)',
    },
  ],
  example: '<Popover open anchor={ref} label="Colour" onClose={close}>…</Popover>',
} satisfies ComponentMeta

export const tooltipMeta = {
  component: 'Tooltip (useTooltip)',
  whenNotToUse: [
    {
      when: 'The content has a link or a button',
      why: 'A tooltip disappears when the pointer leaves, so its controls cannot be reached.',
      instead: '<Popover>',
    },
  ],
  limits: { maxLabelChars: 60 },
  example: 'IconButton shows it from its label; useTooltip for anything else.',
} satisfies ComponentMeta
