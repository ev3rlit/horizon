/** CPU host and mesh ports for the interval reshoot. No renderer, canvas or game commands during exposure. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runtime } from '../../packages/engine/src/public.js'
import { spectatorView } from '../../packages/engine/src/hosting/index.js'
import { loadGltfResult, type Mesh } from '../../packages/rendering/src/scene/index.js'
import {
  authorize,
  dependencies,
  gltfSources,
  pagePool,
  transformKey,
  type Lease,
} from 'everlight-engine/observation'
import { record, type TakeChunk, type TakeGrant } from '@everlight/cinematic-production'
import { performanceAt, type Cue } from '../../packages/engine/src/cinematic/director.js'
import { digest } from '../../packages/engine/src/cinematic/data.js'
import { cases, fields, gamePlan, take } from './host-fixture.js'
import { chunk, header } from './production-source.js'

export const allowed: TakeGrant = (scope, role) =>
  scope.grant === header.grant && ['actor', 'game'].includes(role)
const { ticks, boardTick, activateTick } = cases['P3-A']
const [contactTick, rate] = cases['P5-A'].subframe
const center = (contactTick * 48000) / rate
const cue: Cue = {
  id: cases['P4-B'].cue,
  span: [center - 24000, center + 24000],
  text: 'Go',
  speaker: 'actor',
  lookAt: 'guest',
  prop: 'switch',
  mouth: [],
}

/** Keep the independent receiver alive so a reshoot that advances the game or sends commands is observable. */
export function gameRecording(root: string) {
  const { room, session } = take(
    gamePlan('volatile').open('testRoom', 'journey7', { seed: header.seed }),
  )
  try {
    const live = runtime.host(session),
      [world] = live.list()
    const host = room.commands!,
      driver = take(host.join('driver', 'Ada'))
    const reader = take(room.watch('retake', 'Bo')),
      view = spectatorView(reader)
    const inspect = () => ({
      world: digest(live.snapshot(world)),
      commands: take(host.inspect(driver.scope.participantId)),
      state: fields.slice(0, 5).map((f) => live.read(world, f)),
    })
    const recorder = take(
      record({ ...header, roles: [...header.roles, ['game', 'publicActions', 1]] }, allowed),
    )
    const events: TakeChunk['events'][number][] = []
    const samples = []
    let sequence = 0
    for (let tick = 1; tick <= ticks; tick++) {
      const id =
        tick === 7201
          ? 'move'
          : tick === boardTick
            ? 'board'
            : tick === activateTick
              ? 'activate'
              : undefined
      if (id) {
        const accepted = take(
          driver.exchange({
            kind: 'submit',
            version: 2,
            scope: driver.scope,
            epoch: driver.epoch,
            sequence: ++sequence,
            id,
          }),
        )
        assert.equal(accepted.kind, 'accepted')
      }
      live.step(world, 1)
      const frame = take(reader.poll(view.after))
      assert.equal(frame.point.steps, tick)
      take(view.accept(frame))
      const actor = fields.slice(0, 3).map((f) => view.read(f))
      assert.equal(view.read(fields[5]), undefined)
      samples.push(actor)
      // The authored prop contact and the later game activation are separate occurrences.
      const action = performanceAt(cue, tick * 800)
      if (action?.offset === 24000)
        events.push({
          tick,
          sequence: events.length + 1,
          kind: 'touch',
          payload: { target: action.prop },
        })
      if (id) {
        const progress = take(host.inspect(driver.scope.participantId))
        assert.equal(progress.finalizedThrough, sequence)
        events.push({
          tick,
          sequence: events.length + 1,
          kind: id,
          payload: { actor, command: sequence },
        })
      }
    }
    reader.close()
    // Keep the original actor gap. A timed prop observation never supplies missing joint data.
    take(recorder.append(chunk))
    take(
      recorder.append({
        role: 'game',
        ticks: [1, ticks + 1],
        birth: 1,
        space: 'testWorld',
        originRevision: 2,
        encoding: 'state1',
        gaps: [],
        dependencies: { host: 'testRoom@1' },
        samples,
        events,
      }),
    )
    const sealed = take(recorder.stop()),
      path = join(root, 'take7.json')
    writeFileSync(path, JSON.stringify(sealed), { flag: 'wx' })
    return {
      path,
      digest: sealed.digest,
      inspect,
      events,
      close: () => take(room.close()),
    }
  } catch (e) {
    take(room.close())
    throw e
  }
}

/** A real glTF position stream. The two versions have the same byte length and logical identity. */
export function writeMesh(root: string, right: number) {
  const positions = Buffer.alloc(36)
  const vertices = [1, -0.5, -3, right, 0.5, -3, -1, -0.5, -3]
  vertices.forEach((n, i) => positions.writeFloatLE(n, i * 4))
  writeFileSync(join(root, 'points.bin'), positions)
  const file = join(root, 'panel.gltf')
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [-1, -0.5, -3],
        max: [1, 0.5, -3],
      },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }],
    buffers: [{ uri: 'points.bin', byteLength: positions.length }],
  }
  writeFileSync(file, JSON.stringify(doc))
  const raw = readFileSync(file, 'utf8'),
    base = pathToFileURL(file).href
  const sources = take(gltfSources(JSON.parse(raw), base))
  assert.equal(sources.length, 1)
  const { uri, offset, length } = sources[0]
  const body = readFileSync(new URL(uri)).subarray(
    offset,
    length === undefined ? undefined : offset + length,
  )
  const plan = take(
    dependencies(
      [
        {
          logicalId: 'panel',
          ownerPath: ['panel', 'mesh'],
          role: 'panel',
          kind: 'required',
          revision: 1,
          output: 'mesh',
          expectedType: 'geometry',
          span: cases['P1-D'].span,
        },
      ],
      [{ id: 'panel', type: 'geometry', revision: 1, uri, digest: digest(body) }],
      { base, duration: 2880 },
    ),
  )
  return { raw, base, edge: plan.edges[0], bytes: body.byteLength }
}

/** Count the real converter at the host boundary. Native CPU objects are owned by pool slots. */
export function meshPort(convert: typeof loadGltfResult) {
  const slots = new Map<number, Mesh>()
  const pool = pagePool('cpu', 4096, (slot) => slots.delete(slot))
  const grant = authorize({
    id: header.grant,
    scope: header.scope[0],
    generation: header.scope[1],
    fields: ['panel'],
    span: [0, 7801],
  })
  const leases: Lease[] = []
  return {
    async read(input: ReturnType<typeof writeMesh>, frame: number, lensDegrees: number) {
      const { edge, raw, base, bytes } = input
      assert.ok(edge.impact[0] <= frame && frame < edge.impact[1])
      const recipe = {
        digests: [digest(raw), edge.contentDigest],
        output: edge.output,
        unit: 'm',
        compiler: 'loadGltf',
        version: 1,
        format: 'VEC3-f32',
        compression: 'none',
        quality: 'master',
        lensDegrees,
      }
      const artifactDigest = digest(transformKey(recipe))
      const lease = take(
        pool.reserve(
          {
            grantClass: grant.id,
            artifactDigest,
            output: edge.output,
            page: 'panel',
            bytes,
            quality: recipe.quality,
          },
          grant,
        ),
      )
      leases.push(lease)
      if (!pool.resident(grant).some((page) => page.artifactDigest === artifactDigest)) {
        const { ticket } = take(pool.begin(lease, bytes))
        const parts = take(
          await convert(raw, {
            load: async (path) => {
              const uri = new URL(path, base)
              assert.equal(uri.href, edge.resolvedUri)
              const data = readFileSync(uri)
              assert.equal(digest(data), edge.contentDigest)
              return data
            },
          }),
        )
        assert.equal(parts.meshes.length, 1)
        const mesh = parts.meshes[0]
        assert.equal(mesh.positions.byteLength, bytes)
        slots.set(lease.slot, mesh)
        take(pool.ready(ticket, artifactDigest))
        take(pool.publish([lease]))
      }
      const mesh = slots.get(lease.slot)
      assert.ok(mesh)
      return { mesh, slot: lease.slot }
    },
    close() {
      for (const l of leases) pool.release(l)
      assert.equal(pool.stats().used, 0)
      assert.equal(slots.size, 0)
      grant.revoke()
    },
  }
}
