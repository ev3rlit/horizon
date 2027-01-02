// Evaluator-only physical context. Round 01 remains the default for historical commands.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const file = process.env.EVERLIGHT_STUDY_MANIFEST
const ref = file
  ? JSON.parse(readFileSync(file, 'utf8')).reference
  : { extentM: [3, 3], heightRangeM: 0.027 }
export const extent = ref.extentM[0],
  heightRangeM = ref.heightRangeM
assert.ok(ref.extentM.length === 2 && ref.extentM[1] === extent && Number.isFinite(extent) && extent > 0)
assert.ok(Number.isFinite(heightRangeM) && heightRangeM > 0)
