// Planning 17 A9: canvas path add|remove edits a user PATH value and keeps everything else. Runs against
// a throwaway key under HKCU\Software, never the real Environment key.
import { spawnSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'
import { editPath } from './path.ts'

const KEY = `Software\\CanvasStudioPathTest${process.pid}`
const reg = (...args: string[]) => spawnSync('reg', args, { encoding: 'utf8', windowsHide: true })
const read = () => {
  const out = reg('query', `HKCU\\${KEY}`, '/v', 'Path').stdout
  const m = out.match(/Path\s+(REG_\w+)\s+(.*)/)
  return m ? { kind: m[1], value: (m[2] ?? '').trim() } : null
}

describe.runIf(process.platform === 'win32')('canvas path', { timeout: 30_000 }, () => {
  afterAll(() => reg('delete', `HKCU\\${KEY}`, '/f'))

  it('adds once, keeps other entries and %VARS%, and removes only its own folder', () => {
    reg(
      'add',
      `HKCU\\${KEY}`,
      '/v',
      'Path',
      '/t',
      'REG_EXPAND_SZ',
      '/d',
      '%USERPROFILE%\\bin;C:\\Tools',
      '/f',
    )
    const dir = 'C:\\Users\\Jo Ana\\AppData\\Local\\Programs\\Canvas Studio'
    expect(editPath('add', dir, KEY)).toBe('added')
    expect(read()).toEqual({ kind: 'REG_EXPAND_SZ', value: `%USERPROFILE%\\bin;C:\\Tools;${dir}` })
    expect(editPath('add', `${dir}\\`, KEY)).toBe('already')
    expect(editPath('remove', dir.toUpperCase(), KEY)).toBe('removed')
    expect(read()).toEqual({ kind: 'REG_EXPAND_SZ', value: '%USERPROFILE%\\bin;C:\\Tools' })
    expect(editPath('remove', dir, KEY)).toBe('absent')
  })

  it('makes the value when there is none, and deletes it when canvas was the only entry', () => {
    reg('delete', `HKCU\\${KEY}`, '/f')
    expect(editPath('add', 'C:\\Canvas', KEY)).toBe('added')
    expect(read()).toEqual({ kind: 'REG_EXPAND_SZ', value: 'C:\\Canvas' })
    expect(editPath('remove', 'C:\\Canvas', KEY)).toBe('removed')
    expect(read()).toBeNull()
  })
})
