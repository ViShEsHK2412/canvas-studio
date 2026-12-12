import type { ComponentMeta } from '../meta.ts'

export const fontPickerMeta = {
  component: 'FontPicker',
  whenNotToUse: [
    {
      when: 'Choosing from a short fixed list of options that are not font families',
      why: 'Every row is drawn in its own font and the list is searched, detected and grouped; a few plain options need none of that.',
      instead: '<Select>',
    },
    {
      when: 'Font weight, size or line height',
      why: 'FontPicker writes only a font-family value; the numbers of a font shorthand are scrubbed or typed.',
      instead: '<NumberField> or <SliderRow>',
    },
    {
      when: 'Shown on its own in a panel, always open',
      why: 'It is a picker: it previews while open and commits on Enter, click or close, so it belongs in a popover opened from the value.',
      instead: '<Popover> holding the FontPicker, opened from the font-family value',
    },
  ],
  aliases: ['font selector', 'font menu', 'typeface picker', 'font-family picker'],
  example:
    '<FontPicker value={family} documentFonts={["var(--font-sans)", "Georgia, serif"]} onPreview={preview} onCommit={save} onCancel={restore} />',
} satisfies ComponentMeta
