// Isolated consumer. Only the portable delivery and the control tape cross stdin.
// No authoring files, previous generations or test fixture paths are available here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openRecipe } from '@everlight/procedural-world'
import { generateTerrain } from '@everlight/procedural-world/terrain'
import {
  driveSignature,
  modelSignature,
  terrainSignature,
  value,
  type Tape,
} from './red-mesa-products.js'

const { packageText, tape }: { packageText: string; tape: Tape } = JSON.parse(readFileSync(0, 'utf8'))
const doc = value(openRecipe(packageText))
try {
  assert.equal(JSON.stringify(value(doc.pack())), packageText)
  assert.equal(doc.publication, 1)
  assert.equal(doc.canUndo || doc.canRedo || doc.dirty, false)
  const terrain = generateTerrain(doc.recipe)
  process.stdout.write(
    JSON.stringify({
      content: doc.source.content,
      terrain: terrainSignature(terrain),
      drive: driveSignature(doc, terrain, tape),
      geometry: modelSignature(doc.source).geometry,
    }),
  )
} finally {
  doc.dispose()
}
