import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reviewer } from '../../../src/engine/review.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { cli, root } from './process.js'

for (const name of ['music.meter.yaml', 'stone.motion.yaml']) {
  test('source commands preserve the Studio report for ' + name, () => {
    const file = 'packages/cli/examples/' + name
    const source = { name: file, format: 'yaml' as const, text: readFileSync(root + file, 'utf8') }
    const preview = reviewSource({ ...source, through: 0.5 })
    if (!preview.ok) assert.fail(JSON.stringify(preview.error))
    const { ok: _, ...view } = preview
    const command = cli(['preview', 'source', '-f', file, '--at', '500ms'])
    assert.deepEqual(command.value, view)
    const report = reviewer().validate(source)
    if (!report.ok) assert.fail(JSON.stringify(report.error))
    const { ok: __, ...linked } = report
    assert.deepEqual(cli(['validate', 'source', '-f', file]).value, { ...linked, valid: true })
    assert.equal(linked.part?.values, undefined)
    assert.ok(view.part?.values?.length)
  })
}
