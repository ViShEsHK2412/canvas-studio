import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { setupArgs } from './command.ts'

it('takes the folder given, with or without --from', () => {
  expect(setupArgs(['repo', '--yes']).dir).toBe(resolve('repo'))
  expect(setupArgs([]).dir).toBe(resolve('.'))
  expect(setupArgs(['--from', 'old', 'repo'])).toMatchObject({ dir: resolve('repo'), from: 'old' })
  expect(setupArgs(['repo', '--from', 'old']).dir).toBe(resolve('repo'))
})
