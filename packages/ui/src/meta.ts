/**
 * What a design-system component is for, read by people, agents and (later) scripts/ds-validate.ts.
 * Every `whenNotToUse` names the other component to use instead. Limits are numbers, never words.
 */
export interface ComponentMeta {
  component: string
  whenNotToUse: readonly { when: string; why: string; instead: string }[]
  limits?: {
    maxLabelChars?: number
    maxPerView?: { prop: string; value: string; max: number }
  }
  /** Other names people use for it. */
  aliases?: readonly string[]
  /** Raw HTML elements this component replaces in product code. */
  replaces?: readonly string[]
  /** The canonical call. */
  example: string
  /** Classes and style keys callers may pass (layout only unless loosened). */
  allowedClasses?: readonly string[]
  allowedStyles?: readonly string[]
}

/** Callers may only place a component, never restyle it. */
export const LAYOUT_STYLES = [
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'width',
  'minWidth',
  'maxWidth',
  'flex',
  'alignSelf',
  'justifySelf',
  'gridColumn',
  'gridRow',
] as const
