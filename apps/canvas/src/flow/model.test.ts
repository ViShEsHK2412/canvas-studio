import { describe, expect, it } from 'vitest'
import type { FlowStep } from '../state/api.ts'
import {
  addBeside,
  addChild,
  addPrompt,
  append,
  blocksOf,
  copyOf,
  graft,
  nameOf,
  promptChars,
  remove,
  removeAll,
  rows,
  setPrompt,
} from './model.ts'

const flow: FlowStep[] = [
  { id: 's1', skill: 'emil-typography', phase: 'build' },
  { id: 's2', skill: 'emil-color', phase: 'build' },
  { id: 's3', skill: 'break-ui', phase: 'after', next: ['s4'] },
  { id: 's4', skill: 'better-writing', phase: 'after' },
]
const ids = (r: FlowStep[][]) => r.map((row) => row.map((s) => s.id))

describe('two steps at one level', () => {
  it('a top-level step gets one beside it, in the same row', () => {
    const out = addBeside(flow, 's1', 'verify')
    expect(out.step).toMatchObject({ id: 's5', skill: 'verify', phase: 'build', beside: 's1' })
    expect(ids(rows(out.steps, 'build'))).toEqual([['s1', 's5'], ['s2']])
  })

  it('adding beside the second of a row keeps one row, led by the first', () => {
    const a = addBeside(flow, 's1', 'verify').steps
    const b = addBeside(a, 's5', 'motion')
    expect(b.step?.beside).toBe('s1')
    expect(ids(rows(b.steps, 'build'))).toEqual([['s1', 's5', 's6'], ['s2']])
  })

  it('a branch gets a sibling branch right after it', () => {
    const out = addBeside(flow, 's4', 'restraint')
    expect(out.steps.find((s) => s.id === 's3')?.next).toEqual(['s4', 's5'])
    expect(out.step?.beside).toBeUndefined()
  })

  it('removing the first of a row hands the row to the next one', () => {
    const a = addBeside(addBeside(flow, 's1', 'verify').steps, 's1', 'motion').steps
    const out = remove(a, 's1')
    expect(ids(rows(out.steps, 'build'))).toEqual([['s5', 's6'], ['s2']])
    expect(out.steps.find((s) => s.id === 's5')?.beside).toBeUndefined()
  })
})

describe('copy and paste a block', () => {
  it('copies a step with everything under it, and pastes it under another step with new ids', () => {
    const block = copyOf(flow, 's3')
    expect(block.map((s) => s.id)).toEqual(['s3', 's4'])
    const out = graft(addChild(flow, 's1', block[0]?.skill ?? ''), block)
    expect(out.step).toMatchObject({ id: 's5', skill: 'break-ui', phase: 'build', next: ['s6'] })
    expect(out.steps.find((s) => s.id === 's6')).toMatchObject({
      skill: 'better-writing',
      phase: 'build',
    })
    expect(out.steps.find((s) => s.id === 's1')?.next).toEqual(['s5'])
    // the original is untouched
    expect(out.steps.find((s) => s.id === 's3')?.next).toEqual(['s4'])
  })

  it('a pasted block keeps its place beside a step', () => {
    const block = copyOf(flow, 's3')
    const out = graft(addBeside(flow, 's1', 'break-ui'), block)
    expect(ids(rows(out.steps, 'build'))).toEqual([['s1', 's5'], ['s2']])
  })
})

describe('several blocks at once', () => {
  it('a selected step inside another selected block goes with it', () => {
    const blocks = blocksOf(flow, new Set(['s1', 's3', 's4']))
    expect(blocks.map((b) => b.map((s) => s.id))).toEqual([['s1'], ['s3', 's4']])
  })

  it('removes them all, counting everything under them', () => {
    const out = removeAll(flow, ['s3', 's4', 's1'])
    expect(out.steps.map((s) => s.id)).toEqual(['s2'])
    expect(out.removed).toBe(3)
  })
})

describe('templates', () => {
  it('adds a template after the flow with fresh ids, keeping its links', () => {
    const flow: FlowStep[] = [{ id: 's1', skill: 'emil-color', phase: 'build' }]
    const tpl: FlowStep[] = [
      { id: 's1', skill: 'break-ui', phase: 'after', next: ['s2'] },
      { id: 's2', skill: 'verify', phase: 'after' },
      { id: 's3', skill: 'better-ui', phase: 'after', beside: 's1' },
    ]
    expect(append(flow, tpl)).toEqual([
      flow[0],
      { id: 's2', skill: 'break-ui', phase: 'after', next: ['s3'] },
      { id: 's3', skill: 'verify', phase: 'after' },
      { id: 's4', skill: 'better-ui', phase: 'after', beside: 's2' },
    ])
  })
})

describe('prompt steps', () => {
  it('adds an empty prompt at the top level, before a step or at the end', () => {
    const base: FlowStep[] = [{ id: 's1', skill: 'a', phase: 'build' }]
    const end = addPrompt(base, 'after', null)
    expect(end.step).toEqual({ id: 's2', kind: 'prompt', skill: '', text: '', phase: 'after' })
    expect(addPrompt(base, 'build', 's1').steps.map((s) => s.id)).toEqual(['s2', 's1'])
  })

  it('adds a prompt as a branch under a step or beside it', () => {
    const base: FlowStep[] = [{ id: 's1', skill: 'a', phase: 'after' }]
    const under = addChild(base, 's1', '', true)
    expect(under.steps).toEqual([
      { id: 's1', skill: 'a', phase: 'after', next: ['s2'] },
      { id: 's2', kind: 'prompt', skill: '', text: '', phase: 'after' },
    ])
    expect(addBeside(base, 's1', '', true).step).toMatchObject({ kind: 'prompt', beside: 's1' })
  })

  it('keeps line breaks, trims the ends and counts like the server', () => {
    const one = addPrompt([], 'build', null).steps
    const out = setPrompt(one, 's1', '  Use tokens.  \r\nNo co-author.\n\n')
    expect(out[0]?.text).toBe('Use tokens.\nNo co-author.')
    expect(promptChars(out)).toBe('Use tokens.\nNo co-author.'.length + 24)
    expect(nameOf(out[0] as FlowStep)).toBe('prompt')
  })
})
