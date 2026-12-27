/** P1-D. Count real host effects and mesh transformations independently of screen evidence. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { perspective, project } from 'everlight-engine/camera'
import { lensDelta, openTake, readTake, render } from '@everlight/cinematic-production'
import { capture, verify, outputInputs, type OutputJob } from '@everlight/cinematic-production/node'
import { loadGltfResult } from '../../packages/rendering/src/scene/index.js'
import { cases, denied, take } from './host-fixture.js'
import { allowed, gameRecording, meshPort, writeMesh } from './retake-effects-fixture.js'

test('P1-D · a +4 degree lens edit preserves the recorded actions, timed contacts and mesh conversion', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'retake-effects-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const game = gameRecording(root)
  t.after(game.close)
  const before = game.inspect()
  assert.deepEqual(before.state, [1, 1, 1, 1, 9])
  assert.equal(before.commands.finalizedThrough, 3)
  const converter = t.mock.fn(loadGltfResult)
  const port = meshPort(converter)
  t.after(port.close)
  const { span, frames, fovDeltaDeg }: { span: [number, number]; frames: number; fovDeltaDeg: number } =
    cases['P1-D']
  const firstMesh = writeMesh(root, 0.75)
  async function pass(name: string, mesh: typeof firstMesh, angle: number) {
    const opened = take(openTake(JSON.parse(readFileSync(game.path, 'utf8')), allowed, 'publish'))
    assert.equal(opened.digest, game.digest)
    denied(readTake(opened, 'actor', 6481, allowed), 'cine.missing')
    const track = opened.chunks.find((c) => c.value.role === 'game')!.value
    assert.deepEqual(track.events, game.events)
    const contacts = opened.chunks
      .flatMap((c) => c.value.events)
      .filter((e) => e.kind === 'touch')
      .sort((a, b) => a.tick - b.tick)
    const actions = track.events.filter((e) => e.kind !== 'touch')
    assert.deepEqual(
      contacts.map((e) => [e.tick, e.payload]),
      [
        [6481, { target: 'switch' }],
        [6482, { target: 'panel' }],
      ],
    )
    assert.deepEqual(
      actions.map((e) => [e.tick, e.kind]),
      [
        [7201, 'move'],
        [7320, 'board'],
        [7500, 'activate'],
      ],
    )
    assert.deepEqual(
      [7200, 7201, 7320, 7500].map((tick) => take(readTake(opened, 'game', tick, allowed))),
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 1, 0],
        [1, 1, 1],
      ],
    )
    for (const e of actions)
      assert.deepEqual(
        take(readTake(opened, 'game', e.tick, allowed)),
        (e.payload as { actor: unknown }).actor,
      )
    const destination = join(root, name)
    const job: OutputJob = {
      schema: 'cinematic.job.1',
      source: opened.id,
      revision: String(opened.revision),
      scene: opened.scene[0],
      view: 'observer',
      destination,
      api: 'projection-cpu',
      width: 1,
      height: 1,
      samples: 4,
      frameRange: span,
      cuts: [0, 240, 1080, 1800],
      metadata: { takeDigest: opened.digest, meshDigest: mesh.edge.contentDigest, angle },
    }
    const slots = new Set<number>()
    const observations: unknown[] = []
    const fov: number[] = []
    const count = converter.mock.callCount()
    const published = take(
      await capture(job, {
        inputs: outputInputs({
          source: opened.digest,
          edit: { angle },
          plan: opened.scene,
          assets: mesh.edge.contentDigest,
          renderer: readFileSync(import.meta.filename),
        }),
        authorize: () => allowed(opened, 'game', 'publish'),
        async frame(frame) {
          const degrees = 46 + lensDelta(frame, span, angle)
          fov.push(degrees)
          const { mesh: geometry, slot } = await port.read(mesh, frame, degrees)
          slots.add(slot)
          const point = geometry.positions
          const lens = perspective((degrees * Math.PI) / 180)
          return take(
            await render(job, frame, {
              authorize: () => allowed(opened, 'game', 'read'),
              sample(time) {
                const tick = Math.floor(time * 60)
                const actor = take(readTake(opened, 'game', tick, allowed)) as number[]
                observations.push([tick, ...actor])
                // A one-pixel calibration image stores the projected apex of a real converted triangle.
                const pose = {
                  lens,
                  position: [actor[0], 0, 0] as const,
                  rotation: [0, 0, 0, 1] as const,
                }
                const p = take(project(pose, [point[3], point[4], point[5]], 1392, 600))
                assert.equal(p.visible, true)
                return Float32Array.of((p.x - 696) / 300, p.y / 600, p.deviceDepth)
              },
              audio(start, end) {
                const pcm = new Int16Array(2 * (end - start))
                for (const e of contacts) {
                  const at = e.tick * 800
                  if (at >= start && at < end) {
                    pcm[2 * (at - start)] = e.tick
                    pcm[2 * (at - start) + 1] = -e.tick
                  }
                }
                return pcm
              },
            }),
          )
        },
      }),
    )
    assert.equal(take(await verify(published.manifest)).frames, frames)
    assert.equal(slots.size, 1)
    assert.equal(observations.length, 4 * frames)
    const wave = readFileSync(join(destination, 'audio.wav')).subarray(44)
    const expected = Buffer.alloc(96000 * 4)
    for (const tick of [6481, 6482]) {
      const at = (tick * 800 - 2568 * 2000) * 4
      expected.writeInt16LE(tick, at)
      expected.writeInt16LE(-tick, at + 2)
    }
    assert.ok(wave.equals(expected))
    assert.deepEqual(game.inspect(), before)
    return {
      actions,
      contacts,
      observations,
      wave,
      fov,
      slot: [...slots][0],
      calls: converter.mock.callCount() - count,
      image: readFileSync(join(destination, 'frames/2592.png')),
    }
  }
  const initial = await pass('initial', firstMesh, 0)
  const edited = await pass('lens', firstMesh, fovDeltaDeg)
  assert.deepEqual(initial.actions, edited.actions)
  assert.deepEqual(initial.contacts, edited.contacts)
  assert.deepEqual(initial.observations, edited.observations)
  assert.ok(edited.wave.equals(initial.wave))
  assert.equal(edited.fov[2592 - span[0]] - initial.fov[2592 - span[0]], 4)
  assert.equal(Math.max(...edited.fov), 50)
  assert.ok(!initial.image.equals(edited.image))
  assert.equal(initial.slot, edited.slot)
  assert.deepEqual([initial.calls, edited.calls], [1, 0])

  const other = writeMesh(root, 1.0)
  assert.equal(firstMesh.raw, other.raw)
  assert.equal(firstMesh.bytes, other.bytes)
  assert.equal(firstMesh.edge.resolvedUri, other.edge.resolvedUri)
  assert.notEqual(firstMesh.edge.contentDigest, other.edge.contentDigest)
  const changed = await pass('geometry', other, fovDeltaDeg)
  assert.deepEqual(changed.fov, edited.fov)
  assert.notEqual(changed.slot, edited.slot)
  assert.ok(!changed.image.equals(edited.image))
  assert.equal(changed.calls, 1)
  t.diagnostic(
    JSON.stringify({
      trajectory: [initial.calls, edited.calls, changed.calls],
      contactTicks: edited.contacts.map((e) => e.tick),
      actions: edited.actions.map((e) => [e.tick, e.kind]),
      peakFovDeg: Math.max(...edited.fov),
      samplesPerChannel: edited.wave.length / 4,
      observations: edited.observations.length,
    }),
  )
})
