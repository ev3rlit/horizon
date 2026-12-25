import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { languageTools } from '../packages/engine/src/language'
import { seconds } from '../packages/engine/src/composition'
import { music, stem, onOutput, crossfade, soundtrack } from '../packages/engine/src/audio'
import { vfx, sparks, vfxSequence, emission, space } from '../packages/engine/src/vfx'
import { inspector, readout, valueAt } from '../packages/engine/src/inspection'

const musicDoc = music(
  'Crossing',
  stem('water'),
  stem('air'),
  onOutput('leave', crossfade('air', seconds(2))),
)
const fire = vfx('Fire', sparks())
const documents: Record<string, unknown> = {
  music: musicDoc,
  soundtrack: soundtrack(musicDoc),
  vfx: fire,
  vfxSequence: vfxSequence(fire),
  inspector: inspector('Head', readout('summary', '요약', valueAt('kind'))),
  emission: emission(space('Deck', 'm'), [1, 2, 3], [0, 1, 0], 42),
}
const service = languageTools()
for (const format of ['json', 'yaml'] as const) {
  for (const [id, document] of Object.entries(documents)) {
    test(
      format + ' · the language service recognizes ' + id + ' in the same form as the public schema',
      () => {
        const text = format === 'json' ? JSON.stringify(document) : stringify(document)
        const name = 'deck.' + (id === 'emission' ? 'emission.' : '') + format
        assert.deepEqual(service.diagnostics({ text, name, format }), [])
      },
    )
  }
}
test('unfinished file names select the schema without confusing a parent directory with a suffix', () => {
  function keys(name: string) {
    const result = service.complete({ name, text: '{}', format: 'json' }, 1)
    if (!result.ok) assert.fail(result.error.code)
    return result.value.map((s) => s.label)
  }
  assert.deepEqual(keys('file:///work/port.music.json').sort(), ['id', 'kind', 'parts', 'version'])
  assert.deepEqual(keys('file:///work/port.soundtrack.json').sort(), [
    'kind',
    'music',
    'outputs',
    'version',
  ])
  assert.deepEqual(keys('file:///work/pier.emission.json').sort(), [
    'normal',
    'position',
    'seed',
    'space',
  ])
  assert.deepEqual(keys('file:///work/pier.music.backup/new.json'), keys('new.json'))
})
