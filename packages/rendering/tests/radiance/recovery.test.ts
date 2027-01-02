import assert from 'node:assert/strict'
import test from 'node:test'
import { openFieldView } from '../../src/radiance/recovery'
import { sceneHost } from '../../src/host'
import type { Renderer, ViewOptions } from '../../src/host/types'

test('A conflicting host releases the owned device before a view exists', async () => {
  let releases = 0
  const device = {
    dispose() {
      releases++
    },
  } as Renderer['device']
  await assert.rejects(
    openFieldView(async () => device, {} as ViewOptions, {
      host: sceneHost(),
      output: 'unused',
      guard() {},
    }),
    /Two host modules/,
  )
  assert.equal(releases, 1)
})
