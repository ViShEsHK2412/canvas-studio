import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Engine } from '@canvas/ops'
import { describeError } from '@canvas/schema'
import { canvasFileOps, frameFileOps, mergeFrameOps } from './external.ts'
import type { Persistence } from './persist.ts'
import type { ProjectPaths } from './project.ts'

export interface ExternalResult {
  file: string
  outcome: 'applied' | 'unchanged' | 'rejected' | 'restored'
  message?: string
}

/**
 * The single place that brings content written by someone else (agent, git, text editor) into the
 * live document. Used by the file watcher and by the save path right before it overwrites a file.
 *
 * - frame file with a known base → three-way merge (both sides' changes survive)
 * - frame file without a base   → replace that frame with the file
 * - deleted frame file          → delete the frame (undoable)
 * - deleted canvas.json         → rewrite it from the live document
 * - invalid file                → back it up in .canvas/rejected/ so nothing is lost; doc unchanged
 */
export function createExternalSync(paths: ProjectPaths, engine: Engine) {
  let persistence: Persistence | null = null

  function backup(path: string, content: string): string {
    mkdirSync(paths.rejectedDir, { recursive: true })
    const target = join(paths.rejectedDir, `${basename(path, '.json')}.${Date.now()}.json`)
    writeFileSync(target, content)
    return target
  }

  function apply(path: string, base: string | null, theirs: string | null): ExternalResult {
    const file = basename(path)
    const isCanvas = path === paths.canvasFile
    try {
      if (isCanvas && theirs === null) {
        persistence?.rewrite(path)
        return {
          file,
          outcome: 'restored',
          message: 'canvas.json was deleted and has been rewritten',
        }
      }
      const ops = isCanvas
        ? canvasFileOps(engine.doc, theirs as string)
        : base !== null && theirs !== null
          ? mergeFrameOps(engine.doc, basename(path, '.json'), base, theirs)
          : frameFileOps(engine.doc, basename(path, '.json'), theirs)
      persistence?.acknowledge(path, theirs)
      if (ops.length === 0) return { file, outcome: 'unchanged' }
      engine.commit({ ops, author: 'system', label: `External edit: ${file}` })
      return { file, outcome: 'applied' }
    } catch (error) {
      persistence?.acknowledge(path, theirs)
      const saved = theirs === null ? null : backup(path, theirs)
      return {
        file,
        outcome: 'rejected',
        message: `${describeError(error)}${saved ? `. Your version was saved to ${saved}` : ''}`,
      }
    }
  }

  return {
    attach(p: Persistence) {
      persistence = p
    },
    apply,
  }
}
