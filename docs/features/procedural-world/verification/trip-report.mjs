// Run the two trip tests with PW_DRIVE_TAPES first. Summarize complete output sets only.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const directory = process.argv[2] ?? 'artifacts/drive/tapes'
const read = (name) => JSON.parse(readFileSync(join(directory, name + '.json'), 'utf8'))
const courses = ['A', 'B', 'C', 'D'].flatMap((id) =>
  [1580, 2080].map((bedLength) => {
    const { commands, ...trip } = read(id + '-' + bedLength)
    assert.equal(trip.id, id)
    assert.equal(trip.bedLength, bedLength)
    assert.equal(trip.steps, commands.length * 8)
    assert.equal(trip.input, createHash('sha256').update(JSON.stringify(commands)).digest('hex'))
    assert.ok(trip.reentered > 0 && trip.offset < 1)
    return { ...trip, commandCount: commands.length }
  }),
)
const edit = read('bend')
assert.equal(edit.precision, 'detail')
assert.deepEqual(edit.before, edit.after)
assert.equal(edit.oldControls.edge.surface, 'gravel')
assert.deepEqual(edit.newControls.contacts, ['asphalt'])
console.log(JSON.stringify({ courses, edit }, null, 2))
