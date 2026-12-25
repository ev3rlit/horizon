import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGraph, TargetPool, type RenderPass } from '../packages/scene/src/render-graph'

function pass(name: string, reads: string[], ...writes: string[]): RenderPass<string[]> {
  return { name, reads, writes, run: (log) => log.push(name) }
}

test('the requested outputs schedule shared producers just once, even with reordered declarations', () => {
  const passes = [
    pass('compose', ['lit', 'bloom'], 'screen'),
    pass('debug', ['normal'], 'inspector'),
    pass('filter', ['lit'], 'bloom'),
    pass('scene', ['camera'], 'lit', 'normal'),
  ]
  const plan = compileGraph(passes, ['screen', 'bloom'], { inputs: ['camera', 'unrelated'] })
  assert.deepEqual(plan.passes, ['scene', 'filter', 'compose'])
  const log: string[] = []
  plan.run(log)
  plan.run(log)
  assert.deepEqual(log, [...plan.passes, ...plan.passes])
  assert.deepEqual(
    plan.resources.map(({ name, writer, first, last }) => [name, writer, first, last]),
    [
      ['camera', null, -1, 0],
      ['lit', 'scene', 0, 2],
      ['normal', 'scene', 0, 0],
      ['bloom', 'filter', 1, 3],
      ['screen', 'compose', 2, 3],
    ],
  )
  assert.deepEqual(compileGraph(passes, ['inspector'], { inputs: ['camera'] }).passes, [
    'scene',
    'debug',
  ])
})

test('malformed and dormant branches fail before the first frame', () => {
  const a = pass('a', [], 'x')
  const invalid = (other: RenderPass<string[]>) => () => compileGraph([a, other], ['x'])
  assert.throws(invalid(pass('a', [], 'y')), /Duplicate pass: a/)
  assert.throws(invalid(pass('b', [], 'x')), /Duplicate writer: x/)
  assert.throws(invalid(pass('b', [], 'y', 'y')), /Duplicate writer: y/)
  assert.throws(invalid(pass('b', ['absent'], 'y')), /Missing producer: absent/)
  assert.throws(invalid(pass('b', ['y'], 'y')), /cycle at b/)
  assert.throws(invalid(pass('b', ['x'])), /No output: b/)
  assert.throws(() => compileGraph([a], ['x'], { inputs: ['x'] }), /Duplicate writer/)
  assert.throws(() => compileGraph([a], ['unknown']), /Missing producer/)
  assert.throws(() => compileGraph([a], []), /needs an output/)
  assert.throws(
    () => compileGraph([a], ['x'], { transient: new Map([['absent', 'r8']]) }),
    /Unknown transient/,
  )
  assert.throws(() => compileGraph([pass('a', ['y'], 'x'), pass('b', ['x'], 'y')], ['x']), /cycle at a/)
})

test('alias only compatible non-overlapping targets, preserving exported images to the frame boundary', () => {
  const passes = [
    pass('start', [], 'a'),
    pass('first', ['a'], 'b'),
    pass('second', ['b'], 'c', 'other'),
    pass('end', ['c', 'other'], 'final'),
  ]
  const transient = new Map([
    ['a', 'hdr'],
    ['b', 'hdr'],
    ['c', 'hdr'],
    ['other', 'depth'],
  ])
  const plan = compileGraph(passes, ['final'], { transient })
  const pinned = compileGraph(passes, ['final', 'a'], { transient })
  assert.deepEqual(
    plan.resources.map((r) => r.slot),
    ['hdr#0', 'hdr#1', 'hdr#0', 'depth#0', null],
  )
  assert.equal(pinned.resources.find((r) => r.name === 'c')?.slot, 'hdr#2')
  let created = 0,
    disposed = 0
  const pool = new TargetPool()
  const create = () => {
    created++
    return {
      dispose() {
        disposed++
      },
    }
  }
  assert.throws(() => pool.acquire(plan, 'final', create), /No transient/)
  assert.throws(
    () =>
      pool.acquire(plan, 'a', () => {
        throw Error('allocation')
      }),
    /allocation/,
  )
  assert.equal(pool.size, 0)
  for (let frame = 0; frame < 100; frame++) {
    const a = pool.acquire(plan, 'a', create)
    assert.equal(pool.acquire(plan, 'c', create), a)
    assert.notEqual(pool.acquire(plan, 'b', create), a)
    assert.notEqual(pool.acquire(pinned, 'c', create), a)
    assert.notEqual(pool.acquire(plan, 'other', create), a)
  }
  assert.equal(created, 4)
  assert.equal(pool.size, 4)
  pool.dispose()
  pool.dispose()
  assert.equal(disposed, 4)
  assert.equal(pool.size, 0)
})

test('a failed pass aborts its consumers without poisoning the next submission', () => {
  let fail = true
  const plan = compileGraph(
    [
      pass('start', [], 'x'),
      {
        ...pass('work', ['x'], 'y'),
        run() {
          if (fail) throw Error('rebuild')
        },
      },
      pass('present', ['y'], 'screen'),
    ],
    ['screen'],
  )
  const log: string[] = []
  assert.throws(() => plan.run(log), /rebuild/)
  assert.deepEqual(log, ['start'])
  fail = false
  plan.run(log)
  assert.deepEqual(log, ['start', 'start', 'present'])
})
