import type { CanvasNode, ImageContent } from '@canvas/schema'
import { Button, Captioned, FieldsRow, Section, Select, TextField } from '@canvas/ui'
import { ImageUp } from 'lucide-react'
import { useRef } from 'react'
import { uploadImage } from '../../canvas/insert.ts'
import { useServices, useUi } from '../../state/app.ts'
import { shared } from './edit.ts'
import type { SectionProps } from './fields.tsx'
import s from './inspector.module.css'

const ignore = () => {}

const FITS = [
  { value: 'fill', label: 'Fill (crop to the box)' },
  { value: 'fit', label: 'Fit (show it whole)' },
  { value: 'stretch', label: 'Stretch' },
]

/** Image layers: how the picture fills the box, its description, and replacing it. */
export function ImageSection(p: SectionProps) {
  const services = useServices()
  const file = useRef<HTMLInputElement>(null)
  if (!p.nodes.every((n) => n.type === 'image')) return null
  const image = (n: CanvasNode): ImageContent | undefined => n.image
  const fit = shared(p.nodes, (n) => image(n)?.fit ?? 'fill')
  const alt = shared(p.nodes, (n) => image(n)?.alt ?? '')
  const set = (build: (img: ImageContent) => ImageContent, what: string) =>
    p.ed.commit((n) => (n.image ? { set: { image: build(n.image) } } : null), what)
  return (
    <Section title="Image" collapsible={false}>
      <FieldsRow columns={1}>
        <Select
          label="Fit"
          value={fit}
          disabled={p.disabled}
          options={fit === 'mixed' ? [{ value: 'mixed', label: 'Mixed' }, ...FITS] : FITS}
          onChange={(value) => {
            if (value !== 'mixed')
              void set((img) => ({ ...img, fit: value as ImageContent['fit'] }), 'image fit').catch(
                ignore,
              )
          }}
        />
      </FieldsRow>
      <FieldsRow columns={1}>
        <Captioned caption="Description">
          <TextField
            label="Description for screen readers"
            placeholder={alt === 'mixed' ? 'Mixed' : 'Describe the image'}
            value={alt === 'mixed' ? '' : alt}
            maxLength={500}
            multiline
            allowEmpty
            disabled={p.disabled}
            onCommit={(text) =>
              set((img) => {
                const next = { ...img }
                if (text) next.alt = text
                else delete next.alt
                return next
              }, 'image description')
            }
          />
        </Captioned>
      </FieldsRow>
      <div className={s.actions}>
        <Button disabled={p.disabled} onClick={() => file.current?.click()}>
          <ImageUp size={14} aria-hidden /> Replace image
        </Button>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
        hidden
        onChange={(e) => {
          const picked = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!picked) return
          uploadImage(services, picked)
            .then((src) => set((img) => ({ ...img, src }), 'image'))
            .catch((error: unknown) =>
              useUi.getState().toast({
                level: 'error',
                message:
                  error instanceof Error ? error.message : 'The image could not be replaced.',
              }),
            )
        }}
      />
    </Section>
  )
}
