import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineWorld } from '../../engine/src/world'
import { evaluate } from '../../engine/src/time'
import type { Geometry } from '../../engine/src/compile'
import type { Stage } from '../../engine/src/runtime'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { StageGroup } from '../src/host/stage'

test('one evaluated frame fans out to two cameras; all edits roll back on an incompatible stage', async () => {
  const world = defineWorld(source)
  const group = new StageGroup(),
    log: string[] = []
  const data = {} as Geometry
  const view = (id: string) => ({
    id,
    visible: true,
    prepare: (): Stage => ({
      draw(frame) {
        log.push(id + '@' + frame.t)
      },
      edit() {
        return id === 'a'
          ? {
              commit() {
                log.push('commit')
              },
              rollback() {
                log.push('rollback')
              },
            }
          : undefined
      },
      dispose() {
        log.push(id + ' dispose')
      },
    }),
    draw(stage: Stage, frame: ReturnType<typeof evaluate>) {
      stage.draw(frame)
    },
  })
  const a = view('a'),
    b = view('b')
  await group.add(a)
  const stage = group.prepare(world, data)
  await stage.ready
  stage.draw(evaluate(world, 0))
  await group.add(b)
  stage.draw(evaluate(world, 1))
  assert.deepEqual(log, ['a@0', 'a@1', 'b@1'])
  assert.equal(stage.edit?.(world, data), undefined)
  assert.equal(log.pop(), 'rollback')
  b.visible = false
  stage.draw(evaluate(world, 2))
  assert.equal(log.at(-1), 'a@2')
  group.remove(b)
  group.remove(b)
  stage.dispose()
  assert.deepEqual(log.slice(-2), ['b dispose', 'a dispose'])
})
