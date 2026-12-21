import { describe, expect, it } from 'vitest'
import { candidateFolders } from './folder.ts'

describe('candidateFolders', () => {
  it("puts Claude Code's folder first, then ours, Cursor's list, then the working directory", () => {
    const env = {
      CLAUDE_PROJECT_DIR: 'C:\\a',
      CANVAS_PROJECT_DIR: 'C:\\b',
      WORKSPACE_FOLDER_PATHS: 'C:\\c;C:\\d',
    }
    expect(candidateFolders(env, 'C:\\e')).toEqual(['C:\\a', 'C:\\b', 'C:\\c', 'C:\\d', 'C:\\e'])
  })

  it('skips empty values, repeats and variables the agent left unfilled', () => {
    const env = { CLAUDE_PROJECT_DIR: ' ', CANVAS_PROJECT_DIR: `\${workspaceFolder}` }
    expect(candidateFolders(env, '/repo')).toEqual(['/repo'])
    expect(candidateFolders({ CLAUDE_PROJECT_DIR: '/repo' }, '/repo')).toEqual(['/repo'])
  })
})
