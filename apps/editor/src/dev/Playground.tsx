import {
  AnchorGrid,
  type AnchorValue,
  Button,
  ColorField,
  type ColorFieldValue,
  ColorPicker,
  FieldsRow,
  IconButton,
  Kbd,
  NumberField,
  Popover,
  Section,
  Segmented,
  Select,
  SliderRow,
  StatusDot,
  Switch,
  TextField,
  Toasts,
} from '@canvas/ui'
import { Link, Plus, RotateCw, Trash2, Unlink } from 'lucide-react'
import { useRef, useState } from 'react'

/** Every packages/ui component in its states, on the real tokens. Dev only: /#/playground */
export default function Playground() {
  const [x, setX] = useState(120)
  const [w, setW] = useState(1440)
  const [dir, setDir] = useState<'row' | 'column' | 'grid'>('row')
  const [clip, setClip] = useState(true)
  const [locked, setLocked] = useState(false)
  const [name, setName] = useState('Hero section')
  const [blend, setBlend] = useState('normal')
  const [opacity, setOpacity] = useState(80)
  const [blur, setBlur] = useState(4)
  const [align, setAlign] = useState<AnchorValue | null>({ x: 'start', y: 'start' })
  const [fill, setFill] = useState<ColorFieldValue>({ color: '#3366cc', opacity: 1 })
  const [fillPreview, setFillPreview] = useState<ColorFieldValue | null>(null)
  const [stroke, setStroke] = useState<ColorFieldValue>({
    color: 'oklch(0.7 0.35 150)',
    opacity: 0.5,
  })
  const [log, setLog] = useState<{ id: number; text: string }[]>([])
  const note = (text: string) =>
    setLog((l) => [{ id: (l[0]?.id ?? 0) + 1, text }, ...l].slice(0, 6))
  const [popoverOpen, setPopoverOpen] = useState(false)
  const popoverTrigger = useRef<HTMLButtonElement>(null)
  const shownFill = fillPreview ?? fill
  return (
    <div
      style={{
        display: 'grid',
        placeItems: 'start center',
        gap: 24,
        minHeight: '100dvh',
        padding: '32px 16px',
        background: 'var(--bg-canvas)',
      }}
    >
      <div
        style={{
          width: 'min(280px, 100%)',
          padding: '4px 0',
          background: 'var(--surface-1)',
          border: '1px solid var(--hairline)',
          borderRadius: 8,
        }}
      >
        <Section
          title="Position"
          actions={
            <IconButton label="Add" size="small">
              <Plus size={14} aria-hidden />
            </IconButton>
          }
        >
          <FieldsRow>
            <NumberField handle="X" label="X position" value={x} onCommit={setX} />
            <NumberField handle="Y" label="Y position" value="mixed" onCommit={() => {}} />
          </FieldsRow>
          <FieldsRow trailing>
            <NumberField handle="W" label="Width" value={w} min={1} onCommit={setW} />
            <NumberField handle="H" label="Height" value={null} onCommit={() => {}} />
            <IconButton
              label="Constrain proportions"
              aria-pressed={locked}
              onClick={() => setLocked(!locked)}
            >
              {locked ? <Link size={16} aria-hidden /> : <Unlink size={16} aria-hidden />}
            </IconButton>
          </FieldsRow>
          <FieldsRow>
            <NumberField
              handle={<RotateCw size={14} aria-hidden />}
              label="Rotation"
              unit="°"
              value={0}
              onCommit={() => {}}
            />
            <NumberField
              handle="R"
              label="Radius (disabled)"
              value={8}
              disabled
              onCommit={() => {}}
            />
          </FieldsRow>
        </Section>
        <Section title="Auto layout">
          <Segmented
            label="Direction"
            value={dir}
            onChange={setDir}
            options={[
              { value: 'row', label: 'Row' },
              { value: 'column', label: 'Column' },
              { value: 'grid', label: 'Grid', disabled: true },
            ]}
          />
          <Switch label="Clip content" checked={clip} onChange={setClip} />
          <Switch label="Disabled switch" checked={false} disabled onChange={() => {}} />
          <Select
            label="Blend"
            value={blend}
            onChange={setBlend}
            options={[
              { value: 'normal', label: 'Normal' },
              { value: 'multiply', label: 'Multiply' },
              { value: 'a-very-long', label: 'A very long option label that truncates' },
            ]}
          />
        </Section>
        <Section title="Appearance">
          <SliderRow
            label="Opacity"
            value={opacity}
            min={0}
            max={100}
            unit="%"
            onCommit={(v) => {
              setOpacity(v)
              note(`opacity commit ${v}`)
            }}
            onCancel={() => note('opacity cancel')}
          />
          <SliderRow label="Blur" value={blur} min={0} max={10} step={0.5} onCommit={setBlur} />
          <SliderRow label="Radius (mixed)" value="mixed" min={0} max={64} onCommit={() => {}} />
          <SliderRow label="Disabled" value={30} min={0} max={100} disabled onCommit={() => {}} />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <AnchorGrid label="Alignment" value={align} onChange={setAlign} />
            <AnchorGrid label="Alignment (mixed)" value={null} onChange={setAlign} />
            <AnchorGrid label="Alignment (disabled)" value={align} disabled onChange={() => {}} />
          </div>
        </Section>
        <Section title="Fill">
          <ColorField
            label="Fill"
            color={shownFill.color}
            opacity={shownFill.opacity}
            onPreview={setFillPreview}
            onCommit={(v) => {
              setFillPreview(null)
              setFill(v)
              note(`fill commit ${v.color} ${v.opacity}`)
            }}
            onCancel={() => {
              setFillPreview(null)
              note('fill cancel')
            }}
          />
          <ColorField
            label="Stroke"
            color={stroke.color}
            opacity={stroke.opacity}
            onCommit={(v) => {
              setStroke(v)
              note(`stroke commit ${v.color} ${v.opacity}`)
            }}
          />
          <ColorField
            label="Mixed"
            color="mixed"
            opacity="mixed"
            onCommit={(v) => note(`mixed commit ${v.color} ${v.opacity}`)}
          />
          <ColorField label="Disabled" color="#ff000080" opacity={1} disabled onCommit={() => {}} />
          <output
            aria-live="polite"
            style={{ display: 'block', padding: '0 8px', color: 'var(--fg-muted)', fontSize: 11 }}
          >
            {log.map((line) => (
              <div key={line.id}>{line.text}</div>
            ))}
          </output>
        </Section>
        <Section title="Text and actions">
          <TextField
            label="Name"
            value={name}
            onCommit={setName}
            validate={(v) => (v.length > 40 ? 'Too long' : null)}
          />
          <FieldsRow>
            <Button>Panel button</Button>
            <Button disabled>
              <Trash2 size={14} aria-hidden /> Disabled
            </Button>
          </FieldsRow>
        </Section>
        <Section title="Collapsed by default" defaultOpen={false}>
          <p style={{ color: 'var(--fg-muted)', fontSize: 12 }}>Hidden content</p>
        </Section>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <Button variant="primary">Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <StatusDot kind="connected" label="Connected" />
        <StatusDot kind="connecting" label="Reconnecting…" />
        <StatusDot kind="stopped" label="Stopped" />
        <Kbd>Ctrl</Kbd>
        <Kbd>Z</Kbd>
        <IconButton label="Pill toggle" shape="pill" aria-pressed>
          <Plus size={16} aria-hidden />
        </IconButton>
        <Button
          ref={popoverTrigger}
          aria-expanded={popoverOpen}
          onClick={() => setPopoverOpen(!popoverOpen)}
        >
          Popover
        </Button>
        <Popover
          open={popoverOpen}
          onClose={() => setPopoverOpen(false)}
          anchor={popoverTrigger}
          label="Example popover"
        >
          <div style={{ display: 'grid', gap: 4, padding: 8, width: 200 }}>
            <p style={{ color: 'var(--fg-muted)', fontSize: 12 }}>Escape or click outside.</p>
            <Button>Focusable</Button>
          </div>
        </Popover>
      </div>
      <div
        style={{
          background: 'var(--surface-1)',
          border: '1px solid var(--hairline)',
          borderRadius: 8,
        }}
      >
        <ColorPicker
          color="oklch(0.7 0.35 150)"
          opacity={0.6}
          onCommit={(v) => note(`picker commit ${v.color} ${v.opacity}`)}
        />
      </div>
      <Toasts
        onDismiss={() => {}}
        items={[
          { id: '1', level: 'info', message: 'Applied an external edit to frames/hero.json' },
          {
            id: '2',
            level: 'warning',
            message: 'Ignored invalid edit to frames/x.json: node r1 appears twice',
          },
          { id: '3', level: 'error', message: 'Saving failed: EPERM. Retrying.' },
        ]}
      />
    </div>
  )
}
