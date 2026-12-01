import { describe, expect, it } from 'vitest'
import { ClientMessage, ServerMessage } from './protocol.ts'

const history = { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null }

describe('protocol', () => {
  it('parses every server message the server sends', () => {
    const samples: unknown[] = [
      {
        t: 'welcome',
        v: 1,
        sessionId: 's',
        project: { name: 'p', path: 'C:\\p' },
        rev: 0,
        rootIds: ['p1'],
        nodes: [{ id: 'p1', type: 'page', name: 'Page 1', parentId: null, children: [] }],
        history,
      },
      { t: 'result', id: 'r1', ok: true, value: { id: 'x' } },
      { t: 'result', id: 'r1', ok: true, value: null },
      { t: 'result', id: 'r2', ok: false, error: { code: 'conflict', message: 'nope' } },
      {
        t: 'patch',
        rev: 1,
        txId: 't',
        author: 'user',
        label: 'x',
        ops: [{ op: 'delete', id: 'a' }],
        history,
      },
      { t: 'notice', level: 'warning', message: 'hi' },
      { t: 'pong' },
    ]
    for (const sample of samples) {
      const result = ServerMessage.safeParse(sample)
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true)
    }
  })

  it('rejects inconsistent results and unknown messages', () => {
    expect(ServerMessage.safeParse({ t: 'result', id: 'r', ok: false }).success).toBe(false)
    expect(
      ServerMessage.safeParse({
        t: 'result',
        id: 'r',
        ok: true,
        error: { code: 'x', message: 'y' },
      }).success,
    ).toBe(false)
    expect(ServerMessage.safeParse({ t: 'nope' }).success).toBe(false)
    expect(
      ClientMessage.safeParse({ t: 'cmd', id: 'x'.repeat(65), command: 'a', input: {} }).success,
    ).toBe(false)
    expect(ClientMessage.safeParse({ t: 'hello', v: 1 }).success).toBe(true)
  })
})
