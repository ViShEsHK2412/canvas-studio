import { describe, expect, it } from 'vitest'
import { candidateFolders } from './folder.ts'

describe('candidateFolders', () => {
  it("puts Claude Code's folder first, then ours, Cursor's list, then the working directory", () => {
    const env = {
      CLAUDE_PROJECT_DIR: 'C:\\a',
      CANVAS_PROJECT_DIR: 'C:\\b',
      WORKSPACE_FOLDER_PATHS: 'C:\\c;C:\\d',
    }
    expect(candidateFolders(env, 'C:\\e', 'win32')).toEqual([
      'C:\\a',
      'C:\\b',
      'C:\\c',
      'C:\\d',
      'C:\\e',
    ])
  })

  it('skips empty values, repeats and variables the agent left unfilled', () => {
    const env = { CLAUDE_PROJECT_DIR: ' ', CANVAS_PROJECT_DIR: `\${workspaceFolder}` }
    expect(candidateFolders(env, '/repo', 'linux')).toEqual(['/repo'])
    expect(candidateFolders({ CLAUDE_PROJECT_DIR: '/repo' }, '/repo', 'linux')).toEqual(['/repo'])
  })

  it('keeps a folder whose name has a comma whole (OneDrive for Business)', () => {
    const one = 'C:\\Users\\a\\OneDrive - Contoso, Inc\\site'
    expect(
      candidateFolders({ WORKSPACE_FOLDER_PATHS: `${one};D:\\other` }, 'C:\\x', 'win32'),
    ).toEqual([one, 'D:\\other', 'C:\\x'])
    expect(candidateFolders({ WORKSPACE_FOLDER_PATHS: '/a,b/c:/d' }, '/x', 'linux')).toEqual([
      '/a,b/c',
      '/d',
      '/x',
    ])
  })

  it('never passes on a relative folder, which would resolve against some other folder', () => {
    const env = { CLAUDE_PROJECT_DIR: 'repo', WORKSPACE_FOLDER_PATHS: ' Inc\\site' }
    expect(candidateFolders(env, 'C:\\x', 'win32')).toEqual(['C:\\x'])
    expect(candidateFolders({ CANVAS_PROJECT_DIR: '\\repo' }, 'C:\\x', 'win32')).toEqual(['C:\\x'])
  })

  it('maps Linux paths from an agent inside WSL onto its distro, and drops them elsewhere', () => {
    const cwd = '\\\\wsl$\\Ubuntu\\home\\me\\repo\\src'
    expect(candidateFolders({ CLAUDE_PROJECT_DIR: '/home/me/repo' }, cwd, 'win32')).toEqual([
      '\\\\wsl.localhost\\Ubuntu\\home\\me\\repo',
      cwd,
    ])
    expect(candidateFolders({ CLAUDE_PROJECT_DIR: '/home/me/repo' }, 'C:\\x', 'win32')).toEqual([
      'C:\\x',
    ])
  })
})
