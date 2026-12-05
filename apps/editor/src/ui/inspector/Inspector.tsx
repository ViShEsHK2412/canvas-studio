import type { CanvasNode } from '@canvas/schema'
import {
  DocumentColorsContext,
  FieldsRow,
  IconButton,
  ReadOnly,
  Section,
  SectionResetContext,
  TextField,
} from '@canvas/ui'
import { ArrowUp } from 'lucide-react'
import { useCallback } from 'react'
import { useConnectionState, useServices, useUi } from '../../state/app.ts'
import { typeName } from '../typeName.ts'
import { AlignBar } from './arrange.tsx'
import { documentColors, SelectionColorsSection } from './colors.tsx'
import { editorFor, useSelectedNodes } from './edit.ts'
import { ImageSection } from './image.tsx'
import { LayoutGridSection } from './layoutGrids.tsx'
import { EffectsSection, FillSection, StrokeSection } from './paints.tsx'
import { useSectionReset } from './reset.ts'
import {
  AppearanceSection,
  LayerSection,
  LayoutSection,
  PositionSection,
  SizeSection,
} from './sections.tsx'
import { TextSection } from './text.tsx'
import { textStyleProps, useTextRange } from './textStyle.ts'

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
  const ed = editorFor(services)
  const reset = useSectionReset(nodes, ed)
  const colors = useCallback(() => documentColors(services.store), [services])
  const range = useTextRange(services.textEdit)
  if (nodes.length === 0 || nodes.length !== count) return null
  const p = { nodes, ed, disabled: !online }
  const only = nodes.length === 1 ? (nodes[0] as CanvasNode) : null
  const types = new Set(nodes.map((n) => n.type))
  const frames = types.size === 1 && types.has('frame')
  // Text layers: Typography and Fill read and style ranges of characters (textStyle.ts).
  const typed =
    types.size === 1 && types.has('text')
      ? { ...p, ...textStyleProps(nodes, ed, services.textEdit, range) }
      : p
  // Scootch ElementHead / doop: "Select parent" beside the name (Shift+Enter does the same).
  const parents = [
    ...new Set(
      nodes.flatMap((n) => {
        const parent = n.parentId ? services.store.get(n.parentId) : undefined
        return parent && parent.type !== 'page' ? [parent.id] : []
      }),
    ),
  ]
  const selectParent = (
    <IconButton
      label="Select parent"
      shortcut="Shift+Enter"
      size="small"
      unavailable={parents.length === 0 ? 'already on the page' : undefined}
      onClick={() => useUi.getState().setSelection(parents)}
    >
      <ArrowUp size={14} aria-hidden />
    </IconButton>
  )
  // Offline, values stay readable at full contrast and can't be edited (review 2f #7).
  return (
    <ReadOnly when={!online}>
      <SectionResetContext value={reset}>
        <DocumentColorsContext value={colors}>
          <AlignBar {...p} />
          {only ? (
            <Section title={typeName(only.type)} collapsible={false} actions={selectParent}>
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
            <Section
              title={`${nodes.length} layers selected`}
              collapsible={false}
              actions={selectParent}
            >
              <p className="visually-hidden">Changes here apply to every selected layer.</p>
            </Section>
          )}
          <PositionSection {...p} />
          {frames ? <LayoutSection {...p} /> : null}
          {frames ? <LayoutGridSection {...p} /> : null}
          <SizeSection {...p} />
          <AppearanceSection {...p} />
          <FillSection {...typed} />
          {types.has('text') ? null : <StrokeSection {...p} />}
          <EffectsSection {...p} />
          <SelectionColorsSection {...p} />
          <TextSection {...typed} />
          <ImageSection {...p} />
          <LayerSection {...p} />
        </DocumentColorsContext>
      </SectionResetContext>
    </ReadOnly>
  )
}
