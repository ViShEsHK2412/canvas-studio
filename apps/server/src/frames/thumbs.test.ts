import { describe, expect, it } from 'vitest'
import { type Shooter, type ShotRequest, ThumbRenderer } from './thumbs.ts'

/** A shooter whose renders finish only when the test says so. */
function fakeShooter(slots: number) {
  const started: ShotRequest[] = []
  const finish: (() => void)[] = []
  let running = 0
  let peak = 0
  const shooter: Shooter = {
    slots,
    shoot(r) {
      started.push(r)
      running++
      peak = Math.max(peak, running)
      return new Promise((done) =>
        finish.push(() => {
          running--
          done({ data: Buffer.from(r.url), errors: [] })
        }),
      )
    },
    async idle() {},
  }
  return { shooter, started, finish, peak: () => peak }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
async function drain(f: ReturnType<typeof fakeShooter>) {
  for (let i = 0; i < 50; i++) {
    await tick()
    f.finish.shift()?.()
  }
}

function renderer(f: ReturnType<typeof fakeShooter>, priority: string[] = []) {
  const saved: string[] = []
  const r = new ThumbRenderer({
    port: 1,
    target: () => ({ hash: 'h', width: 10, height: 10 }),
    current: () => null,
    save: (id) => saved.push(id),
    log: () => {},
    shooter: f.shooter,
    priority: () => priority,
  })
  return { r, saved }
}

describe('ThumbRenderer', () => {
  it('renders in every slot at once and never two at a time in one slot', async () => {
    const f = fakeShooter(3)
    const { r, saved } = renderer(f)
    r.enqueue(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    await tick()
    expect(f.started).toHaveLength(3)
    expect(new Set(f.started.map((s) => s.slot))).toEqual(new Set([0, 1, 2]))
    await drain(f)
    expect(saved.sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(f.peak()).toBe(3)
    await r.close()
  })

  it('renders what the user is looking at first', async () => {
    const f = fakeShooter(1)
    const { r, saved } = renderer(f, ['e', 'c'])
    r.enqueue(['a', 'b', 'c', 'd', 'e'])
    await drain(f)
    expect(saved).toEqual(['e', 'c', 'a', 'b', 'd'])
    await r.close()
  })

  it('keeps one slot when the shooter has no pool', async () => {
    const f = fakeShooter(1)
    delete f.shooter.slots
    const { r, saved } = renderer(f)
    r.enqueue(['a', 'b', 'c'])
    await drain(f)
    expect(saved).toEqual(['a', 'b', 'c'])
    expect(f.peak()).toBe(1)
    await r.close()
  })
})
