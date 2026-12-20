import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import { music, soundtrack, crossfade, onOutput, stem } from '../../../src/engine/audio/index.js'
import { seconds } from '../../../src/engine/chrono/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli } from './process.js'

const theme = music('Cove', stem('pier'), stem('sea'), onOutput('sail', crossfade('sea', seconds(2))))
const recording = soundtrack(theme, {
  time: 86400,
  name: 'sail',
  entity: 'Skiff',
  value: 2,
  rule: 'leave',
})

test('the source contract covers score origins and late transition previews shared with Studio', () => {
  const checked = cli(['validate', 'source', '--stdin'], 0, JSON.stringify(theme)).value
  assert.equal(checked.kind, 'music')
  assert.deepEqual(checked.music.stems[1].source.source, ['parts', 1, 'id'])
  assert.equal('frame' in checked.music, false)
  const schema = z.fromJSONSchema(
    cli(['get', 'schema', 'response', '--resource', 'source', '--verb', 'preview']).value,
  )
  for (const [text, format, at] of [
    [stringify(recording), 'yaml', '24h1s'],
    [JSON.stringify(recording), 'json', '86401'],
  ] as const) {
    const expected = reviewSource({ name: '-', format, text, through: 86401 })
    if (!expected.ok) assert.fail(expected.error.code)
    const { ok: _, ...rest } = expected
    const response = cli(['preview', 'source', '--stdin', '--at', at, '--read-only'], 0, text)
    const report = response.value
    assert.deepEqual(report, rest)
    assert.ok(report.music?.frame)
    assert.equal(report.music.frame.progress, 0.5)
    assert.deepEqual(schema.parse(response), response)
    report.music.transitions[0].source.start.offset = -1
    assert.equal(schema.safeParse(response).success, false)
  }
})
