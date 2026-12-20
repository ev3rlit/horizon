import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli, root } from './process.js'

const raw = readFileSync(root + 'packages/cli/examples/grab.rig.yaml', 'utf8')
const base = ['source', '--stdin']
for (const [format, text] of [
  ['yaml', '\uFEFF# 🖐 손잡이\r\n' + raw.replaceAll('\n', '\r\n')],
  ['json', JSON.stringify(parse(raw))],
] as const) {
  test(
    format + ' review follows Studio reach targets and highlights the same token in either outcome',
    () => {
      const source = [...base, '--input-format', format]
      const check = cli(['validate', ...source], 0, text).value
      assert.ok(!('posture' in check))
      for (const through of [0.25, 0.75]) {
        const expected = reviewSource({ name: '-', format, text, through })
        if (!expected.ok) assert.fail(JSON.stringify(expected.error))
        const { ok: _, ...report } = expected
        const answer = cli(['preview', ...source, '--at', through + 's'], 0, text).value
        assert.deepEqual(answer, report)
        const [link] = answer.posture!.constraints!
        assert.deepEqual(
          [link.tip, link.target, link.result.residual],
          ['Wrist', 'Handle', through === 0.25 ? 0 : 1],
        )
        assert.deepEqual(link.source.source, ['constraints', 0, 'target'])
        assert.equal(
          text.slice(link.source.start.offset, link.source.end.offset).replaceAll('"', ''),
          'Handle',
        )
      }
    },
  )
  test(
    format + ' completion filters the chain and resolves the selected goal without allowing a cycle',
    () => {
      const source = [...base, '--input-format', format]
      for (const name of ['Shoulder', 'Elbow', 'Wrist', 'Handle']) {
        const offset = String(text.lastIndexOf(name) + 1)
        const [origin] = cli(['resolve', ...source, '--offset', offset], 0, text).value
        assert.equal(text.slice(origin.start, origin.end).replaceAll('"', ''), name)
        assert.deepEqual(origin.path, [
          'skeleton',
          'joints',
          ['Shoulder', 'Elbow', 'Wrist', 'Handle'].indexOf(name),
          'id',
        ])
        const suggestions = cli(['complete', ...source, '--offset', offset], 0, text).value
        assert.deepEqual(
          suggestions.map((item: { label: string }) => item.label),
          [name],
        )
      }
      const bad =
        text.slice(0, text.lastIndexOf('Handle')) +
        'Wrist' +
        text.slice(text.lastIndexOf('Handle') + 'Handle'.length)
      const diagnosis = cli(['diagnose', ...source], 0, bad).value
      assert.equal(diagnosis.diagnostics[0].code, 'animation.constraintCycle')
      assert.deepEqual(diagnosis.diagnostics[0].source, ['constraints', 0, 'target'])
    },
  )
}
