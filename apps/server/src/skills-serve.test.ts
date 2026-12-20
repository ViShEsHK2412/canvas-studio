import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { filesOf } from './skills-serve.ts'

test('a skill with hundreds of example files still has its SKILL.md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skill-'))
  try {
    mkdirSync(join(dir, 'examples'))
    for (let i = 0; i < 250; i++) writeFileSync(join(dir, 'examples', `${i}.md`), 'x')
    writeFileSync(join(dir, 'SKILL.md'), '# Skill')
    const files = filesOf(dir)
    expect(files['SKILL.md']).toBe('# Skill')
    expect(Object.keys(files)).toHaveLength(200)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
