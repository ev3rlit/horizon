import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify, parse } from 'yaml'
import {
  block,
  compileController,
  controller,
  enclosure,
  inspectController,
  obstacles,
  point,
  post,
  removeObstacle,
  replaceObstacle,
  slide,
  space,
} from '../packages/engine/src/physics'
import { quantity } from '../packages/engine/src/units'
import {
  controllerReviewSchema,
  controllerSummarySchema,
  movementSchema,
  reviewer,
  type ReviewRequest,
} from '../packages/engine/src/review'
import { errorSchema } from '../packages/engine/src/result'
import { game } from '../packages/engine/src/composition'

const room = space('Loft', 'm')
const at = (x: number, z: number) => point(room, x, z)
const layout = controller(
  'Porter',
  room,
  quantity('m', 0.25),
  slide(),
  obstacles(
    enclosure('Rails', at(0, 0), at(8, 6)),
    post('Drum', at(1, 3), quantity('m', 0.45)),
    block('Screen', at(2, 1), at(2, 4)),
  ),
  removeObstacle('Drum'),
  replaceObstacle(block('Screen', at(3, 1), at(3, 5))),
)
const plan = compileController(layout)
const run = reviewer()
const move = { from: at(1, 2), to: at(5, 4) }
for (const format of ['json', 'yaml'] as const) {
  const doc = {
    format,
    name: '선실🔦.' + format,
    text:
      format === 'json'
        ? JSON.stringify(layout, null, 2)
        : '# ⚓\r\n' + stringify(layout, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n'),
  }
  test(
    format +
      ' · traced contacts resolve to the edited obstacle and the exact range in the original file',
    () => {
      const linked = run.validate(doc)
      if (!linked.ok) assert.fail(JSON.stringify(linked))
      assert.equal(linked.kind, 'controller')
      const summary = controllerReviewSchema.parse(linked.controller)
      assert.deepEqual(
        summary.obstacles.map((p) => p.id),
        ['Rails', 'Screen'],
      )
      const compiled = inspectController(plan)
      assert.deepEqual(controllerSummarySchema.parse(compiled), compiled)
      assert.equal(summary.movement, undefined)
      assert.deepEqual(summary.steps[4].previous, summary.steps[2].source)
      const answer = run.preview({ ...doc, move })
      if (!answer.ok || !answer.controller) assert.fail(JSON.stringify(answer))
      const { movement, ...controller } = controllerReviewSchema.parse(answer.controller)
      assert.deepEqual(controller, summary)
      assert.equal(answer.outputs, 0)
      const expected = plan.move(move.from, move.to)
      if (!expected.ok || !movement) assert.fail()
      assert.deepEqual(movementSchema.parse(expected.value), expected.value)
      assert.equal(movement.state, 'slid')
      assert.deepEqual(movement.position, expected.value.position)
      assert.equal(movement.distance, expected.value.distance)
      const contact = movement.legs[0].hit?.contacts[0]
      assert.ok(contact)
      assert.deepEqual(contact.source, summary.obstacles[1].source)
      const { source, start, end, file } = contact.source
      assert.deepEqual(source, ['parts', 2, 'obstacle'])
      assert.equal(file, doc.name)
      assert.deepEqual(
        parse(' '.repeat(start.column - 1) + doc.text.slice(start.offset, end.offset)),
        layout.parts[2].kind === 'replaceObstacle' ? layout.parts[2].obstacle : null,
      )
      assert.deepEqual(JSON.parse(JSON.stringify(answer)), answer)
      assert.equal(Object.isFrozen(move.from), false)
    },
  )
  test(
    format +
      ' · an overlapping request points back to the obstacle without attributing a bad coordinate to the scene',
    () => {
      const result = run.preview({ ...doc, move: { ...move, from: at(3, 2) } })
      if (result.ok) assert.fail()
      assert.equal(result.error.code, 'controller.overlap')
      assert.deepEqual(errorSchema.parse(result.error).path, ['move', 'from'])
      assert.equal(result.error.context.committed, false)
      assert.equal(result.locations.length, 1)
      assert.equal(result.locations[0].match, 'generated')
      assert.deepEqual(result.locations[0].source, ['parts', 2, 'obstacle'])
      assert.deepEqual(result.locations[0].path, result.error.path)
      const wrong = run.preview({ ...doc, move: { ...move, to: point(space('Beach', 'm'), 2, 3) } })
      if (wrong.ok) assert.fail()
      assert.equal(wrong.error.code, 'field.space')
      assert.deepEqual(wrong.error.path, ['move', 'to', 'space', 'id'])
      assert.deepEqual(wrong.locations, [])
      assert.equal(run.preview({ ...doc, move }).ok, true)
    },
  )
}
test('movement previews reject malformed inputs without reading getters or attributing them to the main document', () => {
  const file = { format: 'json' as const, name: 'deck.json', text: JSON.stringify(layout) }
  let read = 0
  for (const [input, path] of [
    [{ ...move, from: { ...move.from, x: NaN } }, ['move', 'from', 'x']],
    [
      {
        ...move,
        get to() {
          read++
          return at(0, 0)
        },
      },
      ['move', 'to'],
    ],
    [{ ...move, source: 'test' }, ['move']],
  ] as const) {
    const r = run.preview({ ...file, move: input } as ReviewRequest)
    if (r.ok) assert.fail()
    assert.deepEqual(r.error.path, path)
    assert.deepEqual(r.locations, [])
    assert.deepEqual(JSON.parse(JSON.stringify(r)), r)
  }
  assert.equal(read, 0)
  const other = run.preview({ ...file, text: JSON.stringify(game()), move })
  if (other.ok) assert.fail()
  assert.equal(other.error.code, 'review.move')
  const mixed = run.preview({ ...file, controls: { wind: 0.5 }, move })
  if (mixed.ok) assert.fail()
  assert.equal(mixed.error.code, 'review.controls')
})
