import type { CanvasNode, Effect, GradientStop, NodeProps, Paint, Stroke } from '@canvas/schema'
import type { ConnectionState } from '../../state/connection.machine.ts'

/**
 * Fixtures for the Properties panel workbench (/#/inspector-states). Each state is a small document
 * (one page of frames) plus the ids to select. Data enters through the DocStore, as in production.
 */

/** A layer and its children, without the structural fields the builder fills in. */
export type Spec = Partial<NodeProps> & {
  id: string
  type: CanvasNode['type']
  name: string
  kids?: Spec[]
}

export interface Fixture {
  group: string
  /** Top-level frames on the page. */
  roots: Spec[]
  select: string[]
  connection?: ConnectionState
}

// ---------------------------------------------------------------- helpers

const fixed = (value: number) => ({ mode: 'fixed' as const, value })
const hug = { mode: 'hug' as const }
const fill = { mode: 'fill' as const }
const solid = (color: string, opacity = 1, visible = true): Paint => ({
  type: 'solid',
  color,
  opacity,
  visible,
})
const stop = (position: number, color: string, opacity = 1): GradientStop => ({
  position,
  color,
  opacity,
})
const line = (color: string, width = 1, extra: Partial<Stroke> = {}): Stroke => ({
  color,
  opacity: 1,
  width,
  align: 'inside',
  visible: true,
  ...extra,
})
const drop = (x: number, y: number, blur: number, spread: number, color: string): Effect => ({
  type: 'dropShadow',
  x,
  y,
  blur,
  spread,
  color,
  visible: true,
})
const PHOTO = `${'3f9a1c'.repeat(10)}e2b4.jpg`

/** Wraps layers in a top-level desktop frame, so they are children (not top-level). */
const desktop = (kids: Spec[], extra: Partial<Spec> = {}): Spec => ({
  id: 'pricing',
  type: 'frame',
  name: 'Pricing — Desktop',
  x: 0,
  y: 0,
  width: fixed(1440),
  height: fixed(2400),
  fills: [solid('#FFFFFF')],
  kids,
  ...extra,
})

// ---------------------------------------------------------------- shared layers

const pricingCard = (extra: Partial<Spec> = {}, kids: Spec[] = []): Spec => ({
  id: 'card',
  type: 'frame',
  name: 'Pricing card',
  x: 120,
  y: 640,
  width: fixed(360),
  height: hug,
  layout: { mode: 'column', gap: 16, padding: [32, 24, 32, 24], align: 'stretch' },
  radius: [16, 16, 16, 16],
  fills: [solid('#FFFFFF')],
  strokes: [line('#E4E4E7')],
  effects: [drop(0, 8, 24, -4, '#0F172A1F')],
  kids,
  ...extra,
})

const rect = (id: string, name: string, extra: Partial<Spec> = {}): Spec => ({
  id,
  type: 'rect',
  name,
  x: 120,
  y: 160,
  width: fixed(360),
  height: fixed(480),
  fills: [solid('#F4F4F5')],
  ...extra,
})

const text = (id: string, name: string, characters: string, extra: Partial<Spec> = {}): Spec => ({
  id,
  type: 'text',
  name,
  x: 120,
  y: 96,
  width: hug,
  height: hug,
  text: { characters, runs: [] },
  fills: [solid('#09090B')],
  ...extra,
})

const in1 = (layer: Spec, select = [layer.id], extra: Partial<Fixture> = {}): Fixture => ({
  group: '',
  roots: [desktop([layer])],
  select,
  ...extra,
})

// ---------------------------------------------------------------- worst-case values

/** 200 characters exactly (Name max in packages/schema node.ts). */
const NAME_200 =
  'Pricing card / Enterprise (annual billing, EU VAT included) — variant B with the testimonial carousel, the “Most popular” ribbon and the legal footnote — handoff v12 final FINAL for Q3 2026 review ok'.slice(
    0,
    200,
  )
const NAME_INTL = '🔥 عرض الجمعة السوداء — Black Friday 黑色星期五 — Ťřïçķÿ Ẓ̌àľğö 👩🏽‍💻🇮🇳'
const FAMILY_120 =
  'Noto Sans Arabic UI, Noto Sans Devanagari UI, Noto Sans CJK SC, Helvetica Neue, Segoe UI Variable Display, sans-serif'
const ALT_500 =
  'Five people from the design team standing around a whiteboard covered in sticky notes during the quarterly planning offsite in Lisbon. On the left, Aleksandra Wiśniewska-Kowalczyk points at a user-journey map; in the middle, Bartholomew Fitzgerald holds a laptop showing the pricing page; on the right, Jo and two other interns laugh at something off camera. Morning light comes from tall windows behind them, and a half-eaten box of pastéis de nata sits on the table in the foreground of the photo.'.slice(
    0,
    500,
  )
const GAMUT = [
  'oklch(0.7 0.37 145)',
  'color(display-p3 1 0 0.2)',
  'oklch(0.95 0.4 100 / 0.5)',
  'rebeccapurple',
  'transparent',
  'currentcolor',
  '#fff',
  '#11223344',
  'lab(52% 120 -100)',
  'hsl(285 100% 50% / 0.333)',
  'color(display-p3 0.123456 0.654321 0.999999 / 0.333333)',
]
const stops16 = (colors: readonly string[]) =>
  Array.from({ length: 16 }, (_, i) =>
    stop(Math.round((i / 15) * 1000) / 1000, colors[i % colors.length] as string),
  )
const WIDE = ['#FF0000', 'oklch(0.7 0.37 145)', '#0000FF', 'color(display-p3 1 0 0.2)']

const fills32: Paint[] = Array.from({ length: 32 }, (_, i): Paint => {
  const color = GAMUT[i % GAMUT.length] as string
  switch (i % 4) {
    case 0:
      return solid(color, (i % 7) / 6, i % 5 !== 0)
    case 1:
      return {
        type: 'linear',
        stops: stops16(WIDE),
        angle: -3600 + i * 7,
        opacity: 1,
        visible: true,
      }
    case 2:
      return {
        type: 'radial',
        stops: [stop(0, color), stop(1, '#00000000')],
        center: { x: 1, y: 0 },
        opacity: 0.5,
        visible: true,
      }
    default:
      return {
        type: 'angular',
        stops: [stop(0, '#6366F1'), stop(0.5, color), stop(1, '#6366F1')],
        angle: 3600,
        center: { x: 0.5, y: 0.5 },
        opacity: 1,
        visible: i % 3 !== 0,
      }
  }
})
const strokes16: Stroke[] = Array.from({ length: 16 }, (_, i) =>
  line(GAMUT[i % GAMUT.length] as string, i === 0 ? 1000 : i === 1 ? 0 : i * 0.25, {
    align: (['inside', 'center', 'outside'] as const)[i % 3] ?? 'inside',
    ...(i % 3 === 0 ? { sides: [1000, 0, 999.99, 0.01] as [number, number, number, number] } : {}),
    ...(i % 2 === 0 ? { dash: [1000, 0.5] as [number, number] } : {}),
    visible: i % 4 !== 3,
  }),
)
const effects16: Effect[] = Array.from({ length: 16 }, (_, i): Effect => {
  if (i % 4 === 2) return { type: 'layerBlur', radius: i === 2 ? 1000 : 0, visible: true }
  if (i % 4 === 3) return { type: 'backgroundBlur', radius: 999.99, visible: i !== 3 }
  return {
    type: i % 2 ? 'innerShadow' : 'dropShadow',
    x: i === 0 ? -1_000_000 : 1_000_000,
    y: i === 0 ? 1_000_000 : -0.01,
    // No upper limit on blur or spread in the schema.
    blur: 250_000,
    spread: -99_999.99,
    color: GAMUT[i % GAMUT.length] as string,
    visible: true,
  }
})

/** 500 layers of every type inside one frame, all selected. */
const many: Spec[] = Array.from({ length: 500 }, (_, i): Spec => {
  const kind = (['rect', 'text', 'ellipse', 'frame', 'image'] as const)[i % 5] ?? 'rect'
  const base = {
    id: `m${i}`,
    name: `Row ${i + 1} / cell`,
    x: (i % 20) * 72,
    y: Math.floor(i / 20) * 48,
  }
  if (kind === 'text')
    return { ...text(base.id, `Cell label ${i + 1}`, `$${(i * 13.37).toFixed(2)}`), ...base }
  if (kind === 'image')
    return {
      ...base,
      type: 'image',
      width: fixed(64),
      height: fixed(40),
      image: { src: PHOTO, fit: 'fill' },
    }
  return {
    ...base,
    type: kind,
    width: fixed(64 + (i % 3)),
    height: fixed(40),
    fills: i % 2 ? [solid('#F4F4F5')] : [],
    ...(kind === 'frame' && i % 10 === 3 ? { layout: { mode: 'row', gap: 4 } } : {}),
  }
})

// ---------------------------------------------------------------- states

type Entry = Omit<Fixture, 'group'>
const group = (name: string, entries: Record<string, Entry>) =>
  Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, { ...v, group: name }]))

export const STATES: Record<string, Fixture> = {
  ...group('Layer', {
    'frame-top-level': { roots: [desktop([])], select: ['pricing'] },
    'frame-nested': in1({
      id: 'testimonial',
      type: 'frame',
      name: 'Testimonial block',
      x: 120,
      y: 1680,
      width: fixed(1200),
      height: fixed(320),
      constraints: { h: 'leftRight', v: 'top' },
      fills: [solid('#FAFAFA')],
      radius: [24, 24, 24, 24],
    }),
    rectangle: in1(
      rect('card-bg', 'Card background', {
        radius: [16, 16, 16, 16],
        strokes: [line('#E4E4E7')],
      }),
    ),
    'rectangle-rotated': in1(
      rect('sticker', 'Sale sticker', {
        x: 412,
        y: 128,
        width: fixed(96),
        height: fixed(40),
        rotation: -12,
        radius: [20, 20, 4, 20],
        cornerSmoothing: 0.6,
        opacity: 0.85,
        blend: 'multiply',
        fills: [solid('#F43F5E')],
      }),
    ),
    ellipse: in1({
      id: 'avatar-ring',
      type: 'ellipse',
      name: 'Avatar ring',
      x: 160,
      y: 720,
      width: fixed(48),
      height: fixed(48),
      strokes: [line('#6366F1', 2, { align: 'outside' })],
    }),
    image: in1({
      id: 'team-photo',
      type: 'image',
      name: 'Team photo',
      x: 720,
      y: 640,
      width: fixed(600),
      height: fixed(400),
      radius: [12, 12, 12, 12],
      image: { src: PHOTO, fit: 'fill', alt: 'The design team at the Lisbon offsite' },
    }),
    'image-no-description': in1({
      id: 'logo',
      type: 'image',
      name: 'Partner logo',
      x: 720,
      y: 1100,
      width: fixed(160),
      height: fixed(48),
      image: { src: PHOTO, fit: 'fit' },
    }),
    'hidden-and-locked': in1(
      rect('old-hero', 'Old hero background', {
        hidden: true,
        locked: true,
        width: fixed(1440),
        height: fixed(720),
        x: 0,
        y: 0,
      }),
    ),
    'custom-tag': in1({ ...pricingCard({ tag: 'article' }), id: 'card' }),
  }),

  ...group('Auto layout', {
    'layout-off': in1({
      id: 'feature-grid',
      type: 'frame',
      name: 'Feature grid',
      x: 120,
      y: 1200,
      width: fixed(1200),
      height: fixed(400),
    }),
    'layout-row': in1({
      id: 'nav',
      type: 'frame',
      name: 'Nav bar',
      x: 0,
      y: 0,
      width: fixed(1440),
      height: hug,
      tag: 'nav',
      layout: {
        mode: 'row',
        gap: 24,
        padding: [16, 32, 16, 32],
        align: 'center',
        justify: 'start',
      },
      fills: [solid('#FFFFFF')],
      strokes: [line('#E4E4E7', 1, { sides: [0, 0, 1, 0] })],
    }),
    'layout-column': in1(
      pricingCard({
        layout: { mode: 'column', gap: 16, padding: [32, 24, 40, 24], align: 'stretch' },
      }),
    ),
    'layout-wrap': in1({
      id: 'tags',
      type: 'frame',
      name: 'Tag list',
      x: 120,
      y: 560,
      width: fixed(480),
      height: hug,
      layout: { mode: 'row', wrap: true, gap: 8, rowGap: 12, align: 'start' },
    }),
    'layout-grid': in1({
      id: 'logos',
      type: 'frame',
      name: 'Logo wall',
      x: 120,
      y: 2000,
      width: fixed(1200),
      height: hug,
      layout: {
        mode: 'grid',
        columns: 4,
        gap: 24,
        rowGap: 32,
        padding: [0, 0, 0, 0],
        align: 'center',
        justify: 'center',
      },
    }),
    'layout-auto-gap': in1({
      id: 'footer-links',
      type: 'frame',
      name: 'Footer links',
      x: 120,
      y: 2300,
      width: fixed(1200),
      height: hug,
      layout: { mode: 'row', gap: 32, justify: 'space-between', align: 'center' },
    }),
    // Penpot extras (research 21 §4): reversed row, space evenly.
    'layout-reverse-evenly': in1({
      id: 'footer-links',
      type: 'frame',
      name: 'Footer links',
      x: 120,
      y: 2300,
      width: fixed(1200),
      height: hug,
      layout: { mode: 'row', gap: 16, justify: 'space-evenly', align: 'end', reverse: true },
    }),
    'layout-no-clip': in1(pricingCard({ clip: false })),
    'flow-child': {
      roots: [
        desktop([
          pricingCard({}, [
            {
              id: 'cta',
              type: 'frame',
              name: 'CTA button',
              width: fill,
              height: hug,
              layout: {
                mode: 'row',
                gap: 8,
                padding: [12, 20, 12, 20],
                align: 'center',
                justify: 'center',
              },
              radius: [8, 8, 8, 8],
              fills: [solid('#4F46E5')],
              tag: 'button',
            },
          ]),
        ]),
      ],
      select: ['cta'],
    },
    'absolute-child': {
      roots: [
        desktop([
          pricingCard({}, [
            rect('ribbon', 'Most popular ribbon', {
              position: 'absolute',
              x: 248,
              y: -12,
              width: fixed(96),
              height: fixed(24),
              radius: [12, 12, 12, 12],
              fills: [solid('#F59E0B')],
              constraints: { h: 'right', v: 'top' },
            }),
          ]),
        ]),
      ],
      select: ['ribbon'],
    },
  }),

  ...group('Fill', {
    'fill-none': in1(rect('hit-area', 'Hit area', { fills: [] })),
    'fill-solid': in1(
      rect('btn-bg', 'Primary button background', {
        fills: [solid('#4F46E5')],
        width: fixed(160),
        height: fixed(44),
      }),
    ),
    'fill-several': in1(
      rect('hero-bg', 'Hero background', {
        width: fixed(1440),
        height: fixed(720),
        fills: [solid('#0F172A'), solid('#6366F1', 0.4), solid('#FFFFFF', 1, false)],
      }),
    ),
    'fill-linear': in1(
      rect('hero-gradient', 'Hero gradient', {
        fills: [
          {
            type: 'linear',
            stops: [stop(0, '#6366F1'), stop(0.55, '#EC4899'), stop(1, '#F59E0B', 0.8)],
            angle: 135,
            opacity: 1,
            visible: true,
          },
        ],
      }),
    ),
    'fill-radial': in1(
      rect('glow', 'Spotlight glow', {
        fills: [
          {
            type: 'radial',
            stops: [stop(0, '#A5B4FC', 0.9), stop(1, '#A5B4FC', 0)],
            center: { x: 0.5, y: 0.3 },
            opacity: 1,
            visible: true,
          },
        ],
      }),
    ),
    'fill-angular': in1({
      id: 'progress',
      type: 'ellipse',
      name: 'Progress ring',
      x: 400,
      y: 400,
      width: fixed(64),
      height: fixed(64),
      fills: [
        {
          type: 'angular',
          stops: [
            stop(0, '#22C55E'),
            stop(0.72, '#22C55E'),
            stop(0.72, '#E4E4E7'),
            stop(1, '#E4E4E7'),
          ],
          angle: 0,
          center: { x: 0.5, y: 0.5 },
          opacity: 1,
          visible: true,
        },
      ],
    }),
    'fill-mixed': {
      roots: [
        desktop([
          rect('starter-bg', 'Starter card background', { fills: [solid('#F4F4F5')] }),
          rect('pro-bg', 'Pro card background', {
            x: 540,
            fills: [solid('#EEF2FF'), solid('#6366F1', 0.08)],
          }),
        ]),
      ],
      select: ['starter-bg', 'pro-bg'],
    },
  }),

  ...group('Stroke', {
    'stroke-none': in1(rect('card-bg', 'Card background', { strokes: [] })),
    'stroke-simple': in1(
      rect('input-bg', 'Email input', {
        width: fixed(320),
        height: fixed(44),
        radius: [8, 8, 8, 8],
        fills: [solid('#FFFFFF')],
        strokes: [line('#D4D4D8')],
      }),
    ),
    'stroke-per-side': in1(
      rect('row', 'Table row', {
        width: fixed(1200),
        height: fixed(56),
        fills: [],
        strokes: [line('#E4E4E7', 1, { sides: [0, 0, 1, 0] })],
      }),
    ),
    'stroke-dashed': in1(
      rect('drop-zone', 'Upload drop zone', {
        radius: [12, 12, 12, 12],
        fills: [solid('#FAFAFA')],
        strokes: [line('#A1A1AA', 2, { dash: [6, 4], align: 'center' })],
      }),
    ),
    'stroke-several': in1(
      rect('focus-ring', 'Focused input', {
        width: fixed(320),
        height: fixed(44),
        strokes: [
          line('#4F46E5', 2, { align: 'outside' }),
          line('#C7D2FE', 4, { align: 'outside', opacity: 0.6 }),
          line('#D4D4D8', 1, { visible: false }),
        ],
      }),
    ),
    'stroke-mixed': {
      roots: [
        desktop([
          rect('a', 'Starter card background', { strokes: [line('#E4E4E7')] }),
          rect('b', 'Pro card background', { x: 540, strokes: [line('#6366F1', 2)] }),
        ]),
      ],
      select: ['a', 'b'],
    },
  }),

  ...group('Effects', {
    'effects-none': in1(rect('flat', 'Flat card', { effects: [] })),
    'effects-shadows': in1(
      rect('raised', 'Raised card', {
        effects: [
          drop(0, 8, 24, -4, '#0F172A1F'),
          {
            type: 'innerShadow',
            x: 0,
            y: 1,
            blur: 0,
            spread: 0,
            color: '#FFFFFF80',
            visible: true,
          },
        ],
      }),
    ),
    'effects-blurs': in1(
      rect('glass', 'Glass header', {
        fills: [solid('#FFFFFF', 0.6)],
        effects: [
          { type: 'backgroundBlur', radius: 24, visible: true },
          { type: 'layerBlur', radius: 4, visible: false },
        ],
      }),
    ),
    'effects-mixed': {
      roots: [
        desktop([
          rect('a', 'Starter card', { effects: [] }),
          rect('b', 'Pro card', { x: 540, effects: [drop(0, 8, 24, -4, '#0F172A1F')] }),
        ]),
      ],
      select: ['a', 'b'],
    },
  }),

  ...group('Text', {
    'text-defaults': in1(text('caption', 'Caption', 'Billed annually')),
    'text-styled': in1(
      text('headline', 'Headline', 'Simple pricing for growing teams', {
        width: fixed(560),
        height: fixed(132),
        tag: 'h1',
        font: {
          family: 'Inter',
          size: 56,
          weight: 700,
          lineHeight: 1.1,
          letterSpacing: -0.02,
          align: 'center',
          case: 'title',
          decoration: 'underline',
          italic: true,
          maxLines: 2,
          trim: true,
        },
      }),
    ),
    'text-auto-height': in1(
      text(
        'body',
        'Plan description',
        'Everything in Starter, plus SSO, audit logs and priority support.',
        {
          width: fixed(312),
          height: hug,
          font: { family: 'Inter', size: 16, lineHeight: 24, weight: 400 },
          fills: [solid('#52525B')],
        },
      ),
    ),
    'text-mixed': {
      roots: [
        desktop([
          text('price', 'Price', '$24', {
            font: { family: 'Inter Display', size: 48, weight: 600 },
          }),
          text('period', 'Billing period', '/ month', {
            x: 220,
            font: { family: 'Inter', size: 16, weight: 400, case: 'lower' },
            width: fixed(80),
          }),
        ]),
      ],
      select: ['price', 'period'],
    },
    // Per-range styling (text overhaul): one layer, runs differ in size, weight, family and
    // colour, so Font / Weight / Size read "Mixed".
    'text-runs': in1(
      text('runs', 'Hero headline', 'Ship faster with fewer meetings', {
        font: { family: 'Inter', size: 40, weight: 400 },
        text: {
          characters: 'Ship faster with fewer meetings',
          runs: [
            { start: 0, length: 11, style: { weight: 800, color: '#4F46E5' } },
            { start: 17, length: 6, style: { size: 56, italic: true, family: 'Georgia' } },
          ],
        },
      }),
    ),
    'text-vertical-align': in1(
      text('cta', 'Button label', 'Start free trial\nNo card needed', {
        width: fixed(320),
        height: fixed(160),
        font: { size: 20, align: 'center', verticalAlign: 'middle', paragraphSpacing: 12 },
      }),
    ),
    'text-long': in1(
      text(
        'legal',
        'Legal footnote',
        `${'Prices exclude VAT where applicable; annual plans renew automatically unless cancelled thirty days before renewal. '.repeat(12)}\nhttps://example.com/terms-and-conditions/enterprise-agreement-2026-final-version-with-annex`,
        {
          width: fixed(420),
          height: hug,
          font: { size: 12, lineHeight: 18, paragraphSpacing: 8, verticalAlign: 'bottom' },
        },
      ),
    ),
  }),

  ...group('Selection', {
    'multi-same': {
      roots: [
        desktop([
          rect('s1', 'Starter card background'),
          rect('s2', 'Pro card background', { x: 540 }),
          rect('s3', 'Enterprise card background', { x: 960 }),
        ]),
      ],
      select: ['s1', 's2', 's3'],
    },
    'multi-mixed-types': {
      roots: [
        desktop([
          pricingCard(),
          rect('btn', 'Button background', { x: 540, width: fixed(160), height: fixed(44) }),
          text('label', 'Button label', 'Start free trial', { x: 560 }),
          {
            id: 'photo',
            type: 'image',
            name: 'Team photo',
            x: 720,
            y: 640,
            width: fixed(600),
            height: fixed(400),
            image: { src: PHOTO, fit: 'fill' },
          },
        ]),
      ],
      select: ['card', 'btn', 'label', 'photo'],
    },
    'multi-frames-mixed-layout': {
      roots: [
        desktop([
          pricingCard(),
          {
            id: 'feature-grid',
            type: 'frame',
            name: 'Feature grid',
            x: 120,
            y: 1200,
            width: fixed(1200),
            height: fixed(400),
          },
        ]),
      ],
      select: ['card', 'feature-grid'],
    },
    'multi-top-and-nested': {
      roots: [
        desktop([pricingCard()]),
        {
          ...desktop([]),
          id: 'mobile',
          name: 'Pricing — Mobile',
          x: 1600,
          width: fixed(390),
          height: fixed(2800),
        },
      ],
      select: ['pricing', 'card'],
    },
    'multi-flow-and-absolute': {
      roots: [
        desktop([
          pricingCard({}, [
            text('plan', 'Plan name', 'Pro'),
            rect('ribbon', 'Most popular ribbon', {
              position: 'absolute',
              x: 248,
              y: -12,
              width: fixed(96),
              height: fixed(24),
            }),
          ]),
        ]),
      ],
      select: ['plan', 'ribbon'],
    },
    'multi-locked-and-unlocked': {
      roots: [
        desktop([
          rect('a', 'Old hero background', { locked: true, hidden: true }),
          rect('b', 'New hero background', { x: 540 }),
        ]),
      ],
      select: ['a', 'b'],
    },
    'nothing-selected': { roots: [desktop([pricingCard()])], select: [] },
  }),

  ...group('Connection', {
    'offline-reconnecting': in1(pricingCard(), ['card'], {
      connection: { kind: 'waiting', attempt: 2, delayMs: 2000, reason: 'connection closed' },
    }),
    'offline-connecting': in1(text('headline', 'Headline', 'Simple pricing'), ['headline'], {
      connection: { kind: 'connecting', attempt: 1 },
    }),
    'offline-failed': in1(
      rect('hero-bg', 'Hero background', { effects: [drop(0, 8, 24, 0, '#0000001A')] }),
      ['hero-bg'],
      {
        connection: { kind: 'failed', reason: 'The server runs a different version.' },
      },
    ),
  }),

  // Phase 2g panel controls: align / distribute, ignore auto layout, presets, selection colours.
  ...group('Arrange', {
    'align-one-child': in1(rect('hero-img', 'Hero image', { x: 312, y: 96 })),
    'align-two': {
      roots: [
        desktop([
          rect('a', 'Starter card background', { y: 160 }),
          rect('b', 'Pro card background', { x: 540, y: 200, height: fixed(400) }),
        ]),
      ],
      select: ['a', 'b'],
    },
    'distribute-three': {
      roots: [
        desktop([
          rect('s1', 'Starter card background', { x: 80 }),
          rect('s2', 'Pro card background', { x: 520 }),
          rect('s3', 'Enterprise card background', { x: 1000 }),
        ]),
      ],
      select: ['s1', 's2', 's3'],
    },
    'align-in-auto-layout': {
      roots: [
        desktop([
          pricingCard({}, [
            text('plan', 'Plan name', 'Pro'),
            text('price', 'Price', '$24'),
            text('blurb', 'Plan description', 'For growing teams'),
          ]),
        ]),
      ],
      select: ['plan', 'price', 'blurb'],
    },
    'align-locked': in1(rect('bg', 'Locked background', { locked: true })),
    'ignore-auto-layout-mixed': {
      roots: [
        desktop([
          pricingCard({}, [
            text('plan', 'Plan name', 'Pro'),
            rect('ribbon', 'Most popular ribbon', {
              position: 'absolute',
              x: 248,
              y: -12,
              width: fixed(96),
              height: fixed(24),
            }),
          ]),
        ]),
      ],
      select: ['plan', 'ribbon'],
    },
    'preset-iphone': {
      roots: [
        {
          ...desktop([]),
          id: 'mobile',
          name: 'Pricing — iPhone 16',
          width: fixed(393),
          height: fixed(852),
        },
      ],
      select: ['mobile'],
    },
    'preset-custom-landscape': {
      roots: [desktop([], { height: fixed(900) })],
      select: ['pricing'],
    },
    'preset-mixed-frames': {
      roots: [
        desktop([]),
        { ...desktop([]), id: 'mobile', name: 'Pricing — Mobile', x: 1600, width: fixed(390) },
      ],
      select: ['pricing', 'mobile'],
    },
    'selection-colors': {
      roots: [
        desktop([
          pricingCard({}, [
            text('plan', 'Plan name', 'Pro'),
            text('price', 'Price', '$24', { fills: [solid('#4F46E5')] }),
            rect('divider', 'Divider', { height: fixed(1), fills: [solid('#E4E4E7')] }),
            rect('badge', 'Badge', { fills: [solid('#4F46E5', 0.1)], strokes: [line('#4F46E5')] }),
          ]),
        ]),
      ],
      select: ['card'],
    },
    'selection-colors-two': {
      roots: [
        desktop([
          rect('a', 'Starter card background', { fills: [solid('#F4F4F5')] }),
          rect('b', 'Pro card background', { x: 540, fills: [solid('#EEF2FF')] }),
        ]),
      ],
      select: ['a', 'b'],
    },
  }),

  ...group('Worst case', {
    'wc-selection-colors-40': in1({
      id: 'palette',
      type: 'frame',
      name: 'Every brand colour, ever',
      x: 0,
      y: 0,
      width: fixed(1200),
      height: fixed(800),
      fills: [solid('color(display-p3 0.123456 0.654321 0.999999 / 0.333333)')],
      kids: Array.from({ length: 40 }, (_, i) =>
        rect(`sw${i}`, `Swatch ${i + 1}`, {
          x: (i % 10) * 120,
          y: Math.floor(i / 10) * 120,
          width: fixed(100),
          height: fixed(100),
          fills: [solid(GAMUT[i % GAMUT.length] as string, ((i % 9) + 1) / 9)],
          strokes: i % 3 ? [] : [line(`oklch(0.${(i % 9) + 1} 0.2 ${i * 9})`)],
        }),
      ),
    }),
    'wc-align-1000-apart': {
      roots: [
        desktop([
          rect('far1', 'Far left', { x: -1_000_000, y: -1_000_000 }),
          rect('far2', 'Far right', { x: 1_000_000, y: 1_000_000, width: fixed(0.01) }),
          rect('far3', 'Middle', { x: 0.333, y: 0.333 }),
        ]),
      ],
      select: ['far1', 'far2', 'far3'],
    },
    'wc-name-200': in1({ ...pricingCard(), name: NAME_200 }),
    'wc-name-intl': in1(text('intl', NAME_INTL, 'عرض لفترة محدودة')),
    'wc-coords-extreme': {
      roots: [
        desktop([], {
          name: 'Exported artboard 2048 (do not touch)',
          x: -1_000_000,
          y: 1_000_000,
          width: fixed(1_000_000),
          height: fixed(1_000_000),
        }),
      ],
      select: ['pricing'],
    },
    'wc-numbers-edge': in1(
      rect('hairline', 'Hairline', {
        x: -999_999.99,
        y: 0.333333,
        width: fixed(0),
        height: fixed(0.01),
        rotation: -359.99,
        opacity: 0.004,
        radius: [10_000, 0, 9_999.99, 0.5],
        cornerSmoothing: 1,
        blend: 'color-dodge',
        constraints: { h: 'leftRight', v: 'topBottom' },
      }),
    ),
    'wc-layout-max': in1({
      ...pricingCard(),
      layout: {
        mode: 'grid',
        columns: 48,
        gap: 10_000,
        rowGap: 9_999.99,
        padding: [10_000, 0, 9_999.99, 0.5],
        align: 'baseline',
        justify: 'space-between',
      },
      width: { mode: 'fixed', value: 1_000_000, min: 100_000, max: 1_000_000 },
    }),
    'wc-fills-32': in1(rect('fx', 'Holographic foil', { fills: fills32 })),
    'wc-gradient-16-stops': in1(
      rect('rainbow', 'Rainbow divider', {
        fills: [{ type: 'linear', stops: stops16(GAMUT), angle: -3600, opacity: 1, visible: true }],
      }),
    ),
    'wc-colors-out-of-srgb': in1(
      rect('p3', 'P3 brand swatch', {
        fills: GAMUT.map((c) => solid(c)),
        strokes: [line('oklch(0.7 0.37 145)', 2), line('color(display-p3 1 0 0.2)')],
        effects: [drop(0, 4, 12, 0, 'oklch(0.6 0.3 300 / 0.4)'), drop(0, 1, 2, 0, 'rebeccapurple')],
      }),
    ),
    'wc-strokes-16': in1(rect('st', 'Neon outline stack', { strokes: strokes16 })),
    'wc-effects-16': in1(rect('ef', 'Elevation test tile', { effects: effects16 })),
    'wc-font-extreme': in1(
      text('display', 'Display numeral', '9', {
        font: {
          family: FAMILY_120,
          size: 1000,
          weight: 950,
          lineHeight: 1000,
          letterSpacing: 5,
          maxLines: 1000,
          align: 'justify',
          case: 'upper',
          decoration: 'strike',
        },
      }),
    ),
    'wc-font-weight-450': in1(
      text('body450', 'Body (variable 450)', 'Body copy', {
        font: { family: 'Inter Variable', weight: 450, letterSpacing: -1, size: 1 },
      }),
    ),
    'wc-image-alt-500': in1({
      id: 'team-photo',
      type: 'image',
      name: 'Team photo',
      x: 720,
      y: 640,
      width: fixed(600),
      height: fixed(400),
      image: { src: PHOTO, fit: 'stretch', alt: ALT_500 },
    }),
    'wc-tag-unlisted': in1({ ...pricingCard(), tag: 'pricing-card-container-element-x' }),
    'wc-select-500': {
      roots: [
        desktop([
          {
            id: 'table',
            type: 'frame',
            name: 'Comparison table',
            x: 0,
            y: 0,
            width: fixed(1440),
            height: fixed(1200),
            kids: many,
          },
        ]),
      ],
      select: many.map((n) => n.id),
    },
    'wc-select-500-same': {
      roots: [
        desktop([
          {
            id: 'table',
            type: 'frame',
            name: 'Comparison table',
            x: 0,
            y: 0,
            width: fixed(1440),
            height: fixed(1200),
            kids: Array.from({ length: 500 }, (_, i) =>
              rect(`c${i}`, `Cell ${i + 1}`, {
                x: (i % 20) * 72,
                y: Math.floor(i / 20) * 48,
                width: fixed(64),
                height: fixed(40),
              }),
            ),
          },
        ]),
      ],
      select: Array.from({ length: 500 }, (_, i) => `c${i}`),
    },
  }),
}

/** Flattens a fixture into the nodes of a welcome message (one page holding the roots). */
export function nodesOf(fixture: Fixture): CanvasNode[] {
  const nodes: CanvasNode[] = [
    {
      id: 'page0',
      type: 'page',
      name: 'Marketing site',
      parentId: null,
      children: fixture.roots.map((r) => r.id),
    },
  ]
  const walk = (spec: Spec, parentId: string) => {
    const { kids = [], ...props } = spec
    nodes.push({ ...props, parentId, children: kids.map((k) => k.id) } as CanvasNode)
    for (const k of kids) walk(k, spec.id)
  }
  for (const r of fixture.roots) walk(r, 'page0')
  return nodes
}
