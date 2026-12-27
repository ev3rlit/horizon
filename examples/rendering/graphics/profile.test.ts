import { test } from 'node:test'
import assert from 'node:assert/strict'
import { profile } from './profile'
test('a separately qualified ANGLE renderer cannot consume Metal timing or capture records', () => {
  const metal = profile(undefined),
    gl = profile('--gl')
  assert.notEqual(metal.path, gl.path)
  assert.equal(metal.args.length, 0)
  assert.ok(gl.args.includes('--use-angle=gl'))
  assert.throws(() => profile('--swiftshader'), /Unknown hardware/)
})

test('fenced hardware cannot inherit prior qualifications, queries or results', () => {
  const profiles = [undefined, '--gl', '--commands', '--fences', '--review', '--staged'].map(profile)
  assert.equal(new Set(profiles.map((p) => p.path)).size, profiles.length)
  assert.equal(profile('--fences').batchSize, 8)
  assert.equal(profile('--review').batchSize, 0)
})
