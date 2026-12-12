import { RulerNeedle } from '@canvas/ui'
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Hand,
  Info,
  MousePointer2,
  Pipette,
  Plus,
  RotateCcw,
  TriangleAlert,
  X,
} from 'lucide-react'
import { Section } from '../kit.tsx'

// Every icon the product uses today (lucide, plus @canvas/ui's own in icons.ts), at the product's 14px.
const ICONS = {
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Hand,
  Info,
  MousePointer2,
  Pipette,
  Plus,
  RotateCcw,
  TriangleAlert,
  X,
  RulerNeedle,
}

export function Icons() {
  return (
    <Section id="icons" title="5 · Icons (lucide + icons.ts, size-icon)">
      <div className="ks-icons">
        {Object.entries(ICONS).map(([name, Icon]) => (
          <figure key={name} className="ks-icon">
            <Icon size={14} aria-hidden />
            <figcaption className="ks-meta">{name}</figcaption>
          </figure>
        ))}
      </div>
    </Section>
  )
}
