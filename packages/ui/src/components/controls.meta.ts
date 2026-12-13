import { type ComponentMeta, LAYOUT_STYLES } from '../meta.ts'

export const buttonMeta = {
  component: 'Button',
  whenNotToUse: [
    {
      when: 'The action is shown as an icon with no words',
      why: 'An icon-only control needs an accessible name and a tooltip, which Button does not add.',
      instead: '<IconButton label="…">',
    },
    {
      when: 'variant="accent" for anything but handing the comment batch to Claude',
      why: 'Blue means selection and "this goes to Claude"; a second blue action makes neither readable.',
      instead: '<Button variant="primary">',
    },
    {
      when: 'Choosing one value out of 2–4 options',
      why: 'A row of Buttons does not say which one is selected.',
      instead: '<Segmented>',
    },
  ],
  limits: { maxLabelChars: 24, maxPerView: { prop: 'variant', value: 'primary', max: 1 } },
  aliases: ['CTA', 'action'],
  replaces: ['button'],
  example: '<Button variant="secondary" onClick={retry}>Try again</Button>',
  allowedStyles: LAYOUT_STYLES,
} satisfies ComponentMeta

export const iconButtonMeta = {
  component: 'IconButton',
  whenNotToUse: [
    {
      when: 'The action needs words to be understood (Try again, Use theirs)',
      why: 'A tooltip only appears on hover; touch and first-time users never see it.',
      instead: '<Button>',
    },
    {
      when: 'size="tool" anywhere but the floating canvas tool bar (a panel header, a field)',
      why: 'The 40px tool square and its inverse pressed state mean "the active canvas tool"; in a panel it breaks the 28px row rhythm.',
      instead: '<IconButton size="default"> (or size="small" inside a field)',
    },
    {
      when: 'Picking one of 2–4 panel options shown as icons (align left / centre / right)',
      why: 'aria-pressed buttons are separate toggles; a one-of choice needs radio semantics.',
      instead: '<Segmented>',
    },
  ],
  limits: { maxLabelChars: 32, maxPerView: { prop: 'size', value: 'tool', max: 8 } },
  aliases: ['tool button', 'icon'],
  example: '<IconButton label="Close" shortcut="Esc"><X size={14} aria-hidden /></IconButton>',
  allowedStyles: LAYOUT_STYLES,
} satisfies ComponentMeta

export const segmentedMeta = {
  component: 'Segmented',
  whenNotToUse: [
    {
      when: 'Five or more options',
      why: 'They no longer fit one row at panel width.',
      instead: '<Select>',
    },
  ],
  example: '<Segmented label="Align" options={ALIGN} value={align} onChange={setAlign} />',
} satisfies ComponentMeta

export const checkboxMeta = {
  component: 'Checkbox',
  whenNotToUse: [
    {
      when: 'The change takes effect immediately, like a setting that turns something on',
      why: 'A checkbox reads as "pick, then confirm"; an instant on/off is a switch.',
      instead: '<Switch>',
    },
  ],
  limits: { maxLabelChars: 40 },
  replaces: ['input[type=checkbox]'],
  example: '<Checkbox label="Clip content" checked={clip} onChange={setClip} />',
} satisfies ComponentMeta

export const switchMeta = {
  component: 'Switch',
  whenNotToUse: [
    {
      when: 'Part of a set of choices that is applied together',
      why: 'Switches act at once; mixing them into a confirm step misleads.',
      instead: '<Checkbox>',
    },
  ],
  limits: { maxLabelChars: 40 },
  example: '<Switch label="Snap to grid" checked={snap} onChange={setSnap} />',
} satisfies ComponentMeta

export const readOnlyMeta = {
  component: 'ReadOnly',
  whenNotToUse: [
    {
      when: 'One control that does not apply to the current selection',
      why: 'ReadOnly keeps values at full contrast as if they still applied; a control that does not apply should look unavailable.',
      instead: '<NumberField disabled> (or <IconButton unavailable="…"> to say why)',
    },
    {
      when: 'The whole panel has nothing to show (no selection)',
      why: 'Read-only values with nothing behind them are noise; say what to do instead.',
      instead: '<Section empty add={…}>',
    },
  ],
  example: '<ReadOnly when={!connected}><NumberField handle="W" label="Width" … /></ReadOnly>',
} satisfies ComponentMeta

export const kbdMeta = {
  component: 'Kbd',
  whenNotToUse: [],
  replaces: ['kbd'],
  example: '<Kbd>Ctrl+Shift+C</Kbd>',
} satisfies ComponentMeta

export const statusDotMeta = {
  component: 'StatusDot',
  whenNotToUse: [
    {
      when: 'Telling the user about one event (saved, failed)',
      why: 'A status dot is a lasting state; an event is a notice.',
      instead: 'Toasts',
    },
  ],
  example: '<StatusDot kind="connected" label="Claude connected" />',
} satisfies ComponentMeta

export const layoutMeta = {
  component: 'FieldsRow, Wide, FieldGroup, Captioned, LabeledRow',
  whenNotToUse: [
    {
      when: 'Separating unrelated groups of settings',
      why: 'These lay out rows inside one group; they draw no heading, fold or divider between groups.',
      instead: '<Section>',
    },
  ],
  example: '<LabeledRow label="Mode"><Select … hideLabel /></LabeledRow>',
} satisfies ComponentMeta

export const anchorGridMeta = {
  component: 'AnchorGrid',
  whenNotToUse: [],
  example: '<AnchorGrid label="Alignment" value={anchor} onChange={setAnchor} />',
} satisfies ComponentMeta
