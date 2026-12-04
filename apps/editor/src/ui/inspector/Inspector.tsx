import type { CanvasNode } from '@canvas/schema'
import { FieldsRow, ReadOnly, Section, TextField } from '@canvas/ui'
import { useConnectionState, useServices, useUi } from '../../state/app.ts'
import { typeName } from '../typeName.ts'
import { editorFor, useSelectedNodes } from './edit.ts'
import { ImageSection } from './image.tsx'
import { EffectsSection, FillSection, StrokeSection } from './paints.tsx'
import {
  AppearanceSection,
  LayerSection,
  LayoutSection,
  PositionSection,
  SizeSection,
} from './sections.tsx'
import { TextSection } from './text.tsx'

const ignore = () => {}

/**
 * Properties panel v1 (PLAN 2e, DESIGN §11): one stack of sections for the selection, a single
 * layer or many. Every control edits all selected layers; differing values read "Mixed".
 */
export function SelectionInspector() {
  const services = useServices()
  const nodes = useSelectedNodes()
  const online = useConnectionState().kind === 'open'
  const count = useUi((u) => u.selection.length)
  if (nodes.length === 0 || nodes.length !== count) return null
  const ed = editorFor(services)
  const p = { nodes, ed, disabled: !online }
  const only = nodes.length === 1 ? (nodes[0] as CanvasNode) : null
  const types = new Set(nodes.map((n) => n.type))
  const frames = types.size === 1 && types.has('frame')
  // Offline, values stay readable at full contrast and can't be edited (review 2f #7).
  return (
    <ReadOnly when={!online}>
      {only ? (
        <Section title={typeName(only.type)} collapsible={false}>
          <FieldsRow columns={1}>
            <TextField
              label={`${typeName(only.type)} name`}
              value={only.name}
              disabled={!online}
              onCommit={(name) => ed.commit(() => ({ set: { name } }), 'name').catch(ignore)}
            />
          </FieldsRow>
        </Section>
      ) : (
        <Section title={`${nodes.length} layers selected`} collapsible={false}>
          <p className="visually-hidden">Changes here apply to every selected layer.</p>
        </Section>
      )}
      <PositionSection {...p} />
      {frames ? <LayoutSection {...p} /> : null}
      <SizeSection {...p} />
      <AppearanceSection {...p} />
      <FillSection {...p} />
      {types.has('text') ? null : <StrokeSection {...p} />}
      <EffectsSection {...p} />
      <TextSection {...p} />
      <ImageSection {...p} />
      <LayerSection {...p} />
    </ReadOnly>
  )
}
