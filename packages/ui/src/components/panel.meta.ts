import type { ComponentMeta } from '../meta.ts'

export const sectionMeta = {
  component: 'Section',
  whenNotToUse: [
    {
      when: 'Grouping two or three related fields inside one section (W and H, X and Y)',
      why: 'A nested Section adds a second header and 32px of chrome for a pair of fields.',
      instead: '<FieldGroup> or <FieldsRow>',
    },
    {
      when: 'Holding content that floats over the canvas (a colour picker, a menu)',
      why: 'A Section is a band of the docked panel, not a raised surface.',
      instead: '<Popover>',
    },
  ],
  limits: { maxLabelChars: 24 },
  example: '<Section title="Type">…</Section>',
} satisfies ComponentMeta

export const toastsMeta = {
  component: 'Toasts',
  whenNotToUse: [
    {
      when: 'An error the user must fix in a field',
      why: 'A toast disappears; a field error stays next to the field until it is fixed.',
      instead: '<FieldError>',
    },
  ],
  limits: { maxLabelChars: 90 },
  aliases: ['notice', 'snackbar'],
  example:
    "<Toasts items={[{ id, level: 'info', message: '2 moved to the trash', action: { label: 'Undo', run } }]} onDismiss={dismiss} />",
} satisfies ComponentMeta
