// Which skills an agent really invoked this turn, read from Claude Code's own transcript (planning 22
// L5). The server used to believe a POST saying so, which anyone could send. Hooks only say which
// transcript to read; what counts is what Claude Code wrote there.
import { existsSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'

const CHUNK = 4 * 1024 * 1024

/**
 * The transcript a hook points at, or null when it isn't one of Claude Code's: `<session>.jsonl`
 * under its projects folder. A subagent has its own file; it must invoke skills itself.
 */
export function transcriptFile(
  root: string,
  session: string,
  path: unknown,
  agent?: string,
): string | null {
  if (typeof path !== 'string' || basename(path) !== `${session}.jsonl`) return null
  const file = resolve(path)
  const rel = relative(resolve(root), file)
  if (!rel || rel.startsWith('..') || resolve(root, rel) !== file) return null
  if (!agent) return file
  if (!/^[\w-]+$/.test(agent)) return null
  return join(dirname(file), session, 'subagents', `agent-${agent}.jsonl`)
}

/** Skills invoked since `prompt` began. Reads back from the end: transcripts reach 100 MB. */
export async function skillsInvoked(file: string, prompt: string): Promise<string[]> {
  if (!existsSync(file)) return []
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const mark = Buffer.from(`"promptId":${JSON.stringify(prompt)}`)
    let start = size
    let data = Buffer.alloc(0)
    let seen = false
    while (start > 0) {
      const from = Math.max(0, start - CHUNK)
      const part = Buffer.alloc(start - from)
      await fh.read(part, 0, part.length, from)
      data = Buffer.concat([part, data])
      start = from
      // The turn's first line may be further back, until a whole chunk adds no more of them.
      const here = data.subarray(0, part.length + mark.length).includes(mark)
      if (seen && !here) break
      seen ||= here
    }
    const at = data.indexOf(mark)
    if (at < 0) return []
    const out: string[] = []
    for (const line of data.subarray(at).toString('utf8').split('\n').slice(1)) {
      if (!line.includes('"Skill"')) continue
      try {
        const entry = JSON.parse(line)
        if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue
        for (const b of entry.message.content)
          if (b?.type === 'tool_use' && b.name === 'Skill' && typeof b.input?.skill === 'string')
            out.push(b.input.skill)
      } catch {
        // A line still being written.
      }
    }
    return out
  } finally {
    await fh.close()
  }
}
