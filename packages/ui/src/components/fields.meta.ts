import type { ComponentMeta } from '../meta.ts'

export const selectMeta = {
  component: 'Select',
  whenNotToUse: [
    {
      when: 'Two to four options that fit on one row',
      why: 'A Segmented control shows every option without a click.',
      instead: '<Segmented>',
    },
    {
      when: 'Running a command, not picking a value',
      why: 'A select keeps a current value; a command has none.',
      instead: '<MenuButton>',
    },
  ],
  replaces: ['select'],
  example: '<Select label="Blend" options={BLENDS} value={blend} onChange={setBlend} />',
} satisfies ComponentMeta

export const menuButtonMeta = {
  component: 'MenuButton',
  whenNotToUse: [
    {
      when: 'Picking a value that the trigger should keep showing (blend mode, font weight)',
      why: 'A Select names its current value in the trigger and is announced as a value picker.',
      instead: '<Select>',
    },
    {
      when: 'A single command with no choices',
      why: 'A menu of one item is an extra click for nothing.',
      instead: '<Button> or <IconButton>',
    },
    {
      when: 'Choosing W/H sizing inside a number field',
      why: 'The trigger has to sit in the field as its 20px suffix slot.',
      instead: '<FieldMenu>',
    },
  ],
  limits: { maxLabelChars: 32 },
  aliases: ['dropdown menu', 'overflow menu', 'more'],
  example:
    '<MenuButton label="Round actions" options={[{ value: "rename", label: "Rename round", action: true }]} onChange={run}><MoreHorizontal size={14} aria-hidden /></MenuButton>',
} satisfies ComponentMeta

export const fieldMenuMeta = {
  component: 'FieldMenu',
  whenNotToUse: [
    {
      when: 'Outside a NumberField `trailing` slot',
      why: 'FieldMenu is drawn as a 20px slot that only reads correctly inside a field box.',
      instead: '<MenuButton>',
    },
    {
      when: 'Five or more choices or a value that needs a label above it',
      why: 'The in-field trigger shows at most one short word.',
      instead: '<Select>',
    },
  ],
  limits: { maxLabelChars: 32 },
  example:
    '<NumberField handle="W" label="Width" trailing={<FieldMenu label="Width sizing" value="hug" text="Hug" options={SIZING} onChange={setSizing} />} … />',
} satisfies ComponentMeta

export const textFieldMeta = {
  component: 'TextField',
  whenNotToUse: [
    {
      when: 'A number the user may want to drag or step',
      why: 'TextField has no scrubbing, arithmetic or arrow-key steps.',
      instead: '<NumberField>',
    },
  ],
  replaces: ['input'],
  example: '<TextField label="Name" value={name} onCommit={rename} />',
} satisfies ComponentMeta

export const numberFieldMeta = {
  component: 'NumberField',
  whenNotToUse: [
    {
      when: 'A bounded value where the range matters (opacity 0–100)',
      why: 'A slider shows where the value sits in its range.',
      instead: '<SliderRow>',
    },
  ],
  example: '<NumberField handle="W" label="Width" value={w} onCommit={setW} />',
} satisfies ComponentMeta

export const sliderRowMeta = {
  component: 'SliderRow',
  whenNotToUse: [
    {
      when: 'An unbounded value (position, size)',
      why: 'A slider needs a minimum and maximum.',
      instead: '<NumberField>',
    },
  ],
  example: '<SliderRow label="Opacity" value={80} min={0} max={100} unit="%" onCommit={set} />',
} satisfies ComponentMeta

export const colorFieldMeta = {
  component: 'ColorField, ColorPicker',
  whenNotToUse: [],
  example: '<ColorField label="Fill" color="#0d99ff" opacity={1} onCommit={set} />',
} satisfies ComponentMeta

export const fieldErrorMeta = {
  component: 'FieldError',
  whenNotToUse: [],
  limits: { maxLabelChars: 90 },
  example: '<FieldError id={errorId}>Width must be a number, like 320</FieldError>',
} satisfies ComponentMeta
