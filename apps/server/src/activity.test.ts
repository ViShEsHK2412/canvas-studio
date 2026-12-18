import { expect, it } from 'vitest'
import { Activity } from './activity.ts'

it('summarizes user actions since the last look, folding repeats', () => {
  const a = new Activity()
  const names: Record<string, string> = { 'object-001': 'Card' }
  const name = (id: string) => names[id]
  a.add('selected', ['object-001'])
  a.add('selected', ['object-002']) // replaces the one before
  a.add('edited', ['object-001'], ['styles.css'])
  a.add('edited', ['object-001'], ['styles.css'])
  a.add('deleted', ['object-009', 'object-010'], undefined, ['Old', 'Older'])
  a.add('commented', [], ['3'])
  expect(a.takeSummary(name)).toEqual([
    'selected object-002',
    'edited object-001 (Card): styles.css ×2',
    'deleted 2 objects: object-009 (Old), object-010 (Older)',
    'sent 3 comments',
  ])
  expect(a.takeSummary(name)).toEqual([])
  a.add('selected', [])
  expect(a.takeSummary(name)).toEqual(['cleared the selection'])
})
