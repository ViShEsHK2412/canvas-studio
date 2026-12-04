import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import type { TextRun } from '../../text/runs.ts'
import { restoreRuns, runsDiffer, SECTION_PROPS } from './reset.ts'

const text = (runs: TextRun[]) =>
  ({
    id: 't',
    type: 'text',
    name: 'T',
    parentId: 'f',
    children: [],
    text: { characters: 'Bold red', runs },
  }) as CanvasNode

const textOf = (n: CanvasNode) => n.text ?? { characters: '', runs: [] }

describe('section reset (break 2g M6)', () => {
  const was = text([
    { start: 0, length: 4, style: { weight: 700 } },
    { start: 5, length: 3, style: { color: '#f00' } },
  ])

  it('Position resets the flip flags with x, y and rotation', () => {
    expect(SECTION_PROPS.Position).toEqual(expect.arrayContaining(['flipX', 'flipY', 'rotation']))
  })

  it('Typography brings back the bold range a panel weight edit cleared, keeping colours', () => {
    const now = text([{ start: 5, length: 3, style: { color: '#0f0' } }])
    expect(runsDiffer(now, was, 'type')).toBe(true)
    expect(restoreRuns(textOf(now), textOf(was), 'type').runs).toEqual([
      { start: 0, length: 4, style: { weight: 700 } },
      { start: 5, length: 3, style: { color: '#0f0' } },
    ])
  })

  it('Fill brings back the range colours, keeping type styles', () => {
    const now = text([{ start: 0, length: 4, style: { weight: 300 } }])
    expect(runsDiffer(now, was, 'color')).toBe(true)
    expect(restoreRuns(textOf(now), textOf(was), 'color').runs).toEqual([
      { start: 0, length: 4, style: { weight: 300 } },
      { start: 5, length: 3, style: { color: '#f00' } },
    ])
  })

  it('never resets runs once the characters changed (that would undo typing)', () => {
    const typed = { ...was, text: { characters: 'Bold red!', runs: [] } } as CanvasNode
    expect(runsDiffer(typed, was, 'type')).toBe(false)
    expect(runsDiffer(was, was, 'color')).toBe(false)
  })
})
