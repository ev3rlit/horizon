import { test } from 'node:test'
import assert from 'node:assert/strict'
import { component, entity, game } from '../../../../../dist/multicore-04/B2/core/composition/index.js'
import { createCpuPool } from '../../../../../dist/multicore-04/B2/core/cpu/internal.js'
import { responder } from '../../../../../dist/multicore-04/B2/core/cpu/endpoint.js'
import { encode, MiB } from '../../../../../dist/multicore-04/B2/core/cpu/wire.js'
import { linkWorlds } from '../../../../../dist/multicore-04/B2/core/worlds/definition.js'
import { ceilings, worldBuild } from '../../../../../dist/multicore-04/B2/core/worlds/resident.js'
import { Owners } from '../../../../../dist/multicore-04/B2/core/worlds/resident-transport.js'
import { asWorldPool, claimWorld } from '../../../../../dist/multicore-04/B2/core/worlds/view.js'
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }
const image = {
  name: '\uB9C8\uC744',
  meter: -0,
  future: void 0,
  data: new Uint8Array(900),
  $cpu: 'user',
}
test('only a locally verified direct success bounds the result, not a chunk or a nonstandard envelope', async () => {
  for (const variant of ['direct', 'chunked', 'extra', 'hidden', 'tampered']) {
    const seen = []
    const pool = createCpuPool(1, 8 * MiB, (_, receive) => {
      const send = responder({ resident: () => image }, (data) => {
        const p = data
        if (p.header.phase === 'run' && variant === 'extra') {
          p.value = { ...p.value, another: 0 }
          p.size = encode(p.value).size
        }
        if (p.header.phase === 'run' && variant === 'hidden') {
          Object.defineProperty(p.value, 'value', { enumerable: false })
          p.size = encode(p.value).size
        }
        if (p.header.phase === 'run' && variant === 'tampered') p.size--
        receive(p)
      })
      return { send, async terminate() {} }
    })
    const lease = claimWorld(asWorldPool(pool))
    try {
      const answer = lease.call(
        0,
        'resident',
        {},
        {
          maxChunkBytes: variant === 'chunked' ? 100 : MiB,
          onReplyBound: (n) => seen.push(n),
        },
      )
      if (variant === 'tampered') await assert.rejects(answer, /workerProtocol/)
      else assert.deepEqual(await answer, image)
      assert.deepEqual(
        seen,
        variant === 'direct' ? [encode({ ok: true, value: image }).size] : [],
        variant,
      )
    } finally {
      await lease.release()
      await pool.close()
    }
    assert.deepEqual(pool.inspect(), empty)
  }
})
test('resident reply and checkpoint limits apply to the inner result including its phase and commit', async () => {
  const project = linkWorlds({
    version: 1,
    definitions: [{ id: 'village', game: game(entity('Mill', component('grain', 1))) }],
  })
  const source = {
    ir: project.ir,
    executionOptions: project.executionOptions,
    build: worldBuild(project),
    managed: false,
    batchBytes: MiB,
  }
  for (const maxChunkBytes of [MiB, 64]) {
    for (const phase of ['install', 'checkpoint']) {
      const response = { phase, baseCommit: 0, value: phase === 'install' ? source.build : image }
      const actual = encode(response).size
      const envelope = encode({ ok: true, value: response }).size
      assert(envelope > actual)
      for (const budget of [envelope, actual, actual - 1]) {
        const limits = {
          ...ceilings,
          maxChunkBytes,
          [phase === 'install' ? 'replyBytes' : 'checkpointBytes']: budget,
        }
        const pool = createCpuPool(1, 8 * MiB, (_, receive) => {
          const send = responder(
            {
              resident: (data) => {
                const { phase: phase2, baseCommit } = data
                return { phase: phase2, baseCommit, value: phase2 === 'install' ? source.build : image }
              },
            },
            receive,
          )
          return { send, async terminate() {} }
        })
        const owners = new Owners(project, source, limits, claimWorld(asWorldPool(pool)))
        try {
          if (phase === 'checkpoint') await owners.install()
          const answer = phase === 'checkpoint' ? owners.checkpoint() : owners.install()
          if (budget < actual)
            await assert.rejects(answer, (e) => {
              const error = e
              assert.equal(error.data.code, 'world.workerCapacity')
              assert.deepEqual(error.data.context, { limit: budget, actual })
              return true
            })
          else {
            assert.deepEqual(await answer, phase === 'checkpoint' ? [image] : [[]])
            assert.equal(
              owners.managed,
              encode(source).size * 2 + (phase === 'checkpoint' ? encode(image).size : 0),
            )
          }
        } finally {
          await owners.close()
          await pool.close()
        }
        assert.deepEqual(pool.inspect(), empty)
      }
    }
  }
})
