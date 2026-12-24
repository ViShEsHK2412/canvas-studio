import { describe, expect, it } from 'vitest'
import { type Design, search } from './search.ts'

const d = (p: Partial<Design>): Design => ({
  id: 'x',
  name: '',
  round: '',
  branch: '',
  text: '',
  comments: [],
  used: false,
  edited: 0,
  ...p,
})

const all = [
  d({ id: 'a', name: 'Pricing card · B', round: 'Billing', text: 'Pro plan Upgrade', edited: 3 }),
  d({
    id: 'b',
    name: 'Note',
    round: 'Use this one',
    comments: ['combine the D and B'],
    used: true,
    edited: 2,
  }),
  d({ id: 'c', name: 'Address bar', round: 'Live screen', branch: 'feat/live-screens', edited: 5 }),
]

describe('search', () => {
  it('lists everything, newest first, with no query', () => {
    expect(search(all, '').map((h) => h.d.id)).toEqual(['c', 'a', 'b'])
  })
  it('needs every word to match somewhere', () => {
    expect(search(all, 'pricing upgrade').map((h) => h.d.id)).toEqual(['a'])
    expect(search(all, 'pricing combine')).toEqual([])
  })
  it('says why when the name did not match', () => {
    expect(search(all, 'combine')[0]?.why).toEqual({
      label: 'Comment',
      text: '“combine the D and B”',
    })
    expect(search(all, 'upgrade')[0]?.why.label).toBe('On the page')
    expect(search(all, 'feat')[0]?.why).toEqual({ label: 'Branch', text: 'feat/live-screens' })
    expect(search(all, 'pricing')[0]?.why).toEqual({ label: '', text: 'Billing' })
  })
  it('ranks names over page text', () => {
    const two = [d({ id: 'p', text: 'note' }), d({ id: 'n', name: 'Note' })]
    expect(search(two, 'note').map((h) => h.d.id)).toEqual(['n', 'p'])
  })
  it('narrows with filters', () => {
    expect(search(all, 'is:used').map((h) => h.d.id)).toEqual(['b'])
    expect(search(all, 'has:comment').map((h) => h.d.id)).toEqual(['b'])
    expect(search(all, 'branch:live').map((h) => h.d.id)).toEqual(['c'])
  })
  it('cuts long page text around the match', () => {
    const long = d({ text: `${'lorem '.repeat(30)}needle after` })
    const why = search([long], 'needle')[0]?.why.text ?? ''
    expect(why.startsWith('“…')).toBe(true)
    expect(why).toContain('needle')
  })
})
