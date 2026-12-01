import {
  Button,
  FieldsRow,
  IconButton,
  Kbd,
  NumberField,
  Section,
  Segmented,
  Select,
  StatusDot,
  Switch,
  TextField,
  Toasts,
} from '@canvas/ui'
import { Link, Plus, RotateCw, Trash2, Unlink } from 'lucide-react'
import { useState } from 'react'

/** Every packages/ui component in its states, on the real tokens. Dev only: /#/playground */
export default function Playground() {
  const [x, setX] = useState(120)
  const [w, setW] = useState(1440)
  const [dir, setDir] = useState<'row' | 'column' | 'grid'>('row')
  const [clip, setClip] = useState(true)
  const [locked, setLocked] = useState(false)
  const [name, setName] = useState('Hero section')
  const [blend, setBlend] = useState('normal')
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
