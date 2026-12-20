// A moving probe drives the same floor that arrests the body. Compare the
// runtime with free-fall time and speed computed from the raw R16 endpoints.
import assert from 'node:assert/strict'
import {
  component,
  entity,
  event,
  field as eventField,
  numberInput,
  payload,
  set,
  when,
} from '../../../src/engine/composition/index.ts'

export async function followGround(call, field, report, points, heights) {
  const { lattice, bounds } = report
  const start = heights.indexOf(bounds.max)
  assert.ok(start >= 0)
  const position = (i) => ({ x: points.x[i], z: points.z[i] })
  const first = position(start)
  let next
  for (const [i, height] of heights.entries()) {
    const d = bounds.max - height
    if (d <= 0 || points.x[i] === first.x || points.z[i] === first.z) continue
    if (next === undefined || Math.abs(d - 5) < Math.abs(bounds.max - heights[next] - 5)) next = i
  }
  assert.notEqual(next, undefined)
  const low = position(next)
  const drop = heights[start] - heights[next]
  const docs = {
    'topography.json': field,
    'limits.json': bounds,
    'start.json': { space: lattice.space, ...first },
    'acceleration.json': { unit: 'm/s2', min: 0, max: 20 },
  }
  async function make(file, ...args) {
    docs[file] = await call(args, docs)
    return docs[file]
  }
  await make(
    'elevation.json',
    'query',
    'field',
    '-f',
    'topography.json',
    '--point',
    'start.json',
    '--emit',
    'measure',
  )
  await make(
    'ledge.json',
    'create',
    'floor',
    '-f',
    'elevation.json',
    '--accepts',
    'limits.json',
    '--impact',
    'land',
  )
  await make('offset.json', 'create', 'measure', '--value', '2', '--unit', 'm')
  await make(
    'release.json',
    'compose',
    'measure',
    'sum',
    '-f',
    'elevation.json',
    '--with',
    'offset.json',
  )
  await make('g.json', 'create', 'measure', '--unit', 'm/s2', '--value', '4')
  await make(
    'body.json',
    'create',
    'motion',
    'Rock',
    '--height',
    'release.json',
    '--floor',
    'ledge.json',
    '--gravity',
    'g.json',
    '--accepts',
    'acceleration.json',
    '--cadence',
    'physics',
    '--frequency',
    '60',
  )
  await make('scene.json', 'compile', 'motion', '-f', 'body.json')
  await make('inlet.json', 'compile', 'motion', '-f', 'body.json', '--emit', 'floor')
  const fields = []
  for (const key of ['x', 'z']) {
    const { min, max } = lattice[key]
    fields.push(eventField(key, numberInput(min, max)))
    docs['extent.json'] = { unit: 'm', min, max }
    await make(
      key + '.json',
      'create',
      'port',
      'Position.' + key,
      '--direction',
      'output',
      '--cadence',
      'gps',
      '--space',
      lattice.space.id,
      '-f',
      'extent.json',
    )
  }
  const [x, z] = fields
  docs['probe.json'] = entity(
    'Position',
    component('x', first.x),
    component('z', first.z),
    when(event('move', x, z), set('x', payload(x)), set('z', payload(z))),
  )
  docs['ports.json'] = [docs['x.json'], docs['z.json']]
  await make('position.json', 'attach', 'port', '-f', 'probe.json', '--with', 'ports.json')
  await make('terrain.json', 'compose', 'game', '-f', 'scene.json', '--with', 'position.json')
  await make('floor.json', 'connect', 'field', '-f', 'topography.json', '--x', 'x.json', '--z', 'z.json')
  await make('link.json', 'connect', 'port', '-f', 'floor.json', '--target', 'inlet.json', '--sample')
  await make('survey.json', 'create', 'signals', 'Survey', '--game', 'terrain.json', '-f', 'link.json')

  // The 75th step precedes an input at the same time. Motion starts on step 76.
  const departure = 1.25
  const fallTime = Math.sqrt((2 * drop) / 4)
  const returnAt = Math.ceil(departure + fallTime) + 1
  const final = String(returnAt + 1) + 's'
  const send = (at, point) => [
    '--game',
    'terrain.json',
    '--event',
    'move',
    '--at',
    String(at),
    '--value',
    JSON.stringify(point),
  ]
  await make('leave.json', 'create', 'replay', ...send(departure, low))
  await make('travel.json', 'compose', 'replay', '-f', 'leave.json', ...send(returnAt, first))
  const source = ['-f', 'survey.json', '--replay', 'travel.json']
  const replay = (at) => call(['replay', 'signals', ...source, '--at', at], docs)
  const initial = await replay('1.25s')
  assert.deepEqual(initial.links[0].sources, ['Position.x', 'Position.z'])
  assert.equal(initial.state.values['Rock.floor'], heights[start])
  assert.equal(initial.state.values['Position.z'], low.z)
  assert.equal(initial.state.values['Rock.grounded'], 1)
  const moving = await replay('1266667us')
  assert.equal(moving.state.values['Rock.floor'], heights[next])
  assert.equal(moving.state.values['Rock.grounded'], 0)
  const run = await replay(final)
  const contact = Math.round(((75 + Math.ceil(60 * fallTime)) / 60) * 1e6) / 1e6
  assert.deepEqual(
    run.outputs.map((o) => [o.name, o.time]),
    [
      ['land', 1],
      ['land', contact],
    ],
  )
  const speedError = Math.max(
    Math.abs(run.outputs[0].value - 4),
    Math.abs(run.outputs[1].value - Math.sqrt(8 * drop)),
  )
  assert.ok(speedError < 1e-8, 'Impact speed difference ' + speedError)
  assert.equal(run.state.values['Rock.height'], heights[start])
  assert.equal(run.state.values['Rock.grounded'], 1)
  await make('checkpoint.json', 'create', 'snapshot', ...source, '--at', '1266667us')
  const resumed = await call(['inspect', 'snapshot', '-f', 'checkpoint.json', '--at', final], docs)
  assert.deepEqual(resumed.outputs, run.outputs.slice(1))
  assert.deepEqual(resumed.state, run.state)
  return { drop, contact, impact: run.outputs[1].value, speedError }
}
