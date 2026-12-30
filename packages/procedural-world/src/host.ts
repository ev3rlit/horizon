/** Present a committed procedural world with matching wind inputs and terrain rasters. @module */
import type { WorldCommit } from 'everlight-engine/worlds'
import { cadence } from 'everlight-engine/signals'
import { range } from 'everlight-engine/units'
import { frequency, library, defineFeature } from 'everlight-engine/composition'
import { EngineFault, ok, type Result } from 'everlight-engine/result'
import { z } from 'zod'
import type { Device } from '@everlight/rendering/device'
import type { RenderPort, Document } from '@everlight/rendering'
import {
  createRenderer,
  type Camera,
  type RenderView,
  type RenderWorld,
  type HostModule,
} from '@everlight/rendering/host'
import { fieldHost, type Raster } from '@everlight/rendering/features'
import { linkRendering, openPresentation } from '@everlight/rendering/integration'

function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const wind = (id: string): RenderPort => ({
  id,
  quantity: 'wind',
  components: ['x', 'y', 'z'],
  port: {
    direction: 'both',
    range: range('m/s', -100, 100),
    clock: cadence('sim', frequency(120)),
    space: 'basin',
  },
})

export type GroundGrids = { bed: Raster; detail: Raster }
export type DisplayCut<S> = {
  world: RenderWorld
  camera: Camera
  size: readonly [number, number]
  grids: GroundGrids
  commit: WorldCommit<S>
  publication: number
}
export type SeenFrame = {
  seq: number
  device: number
  publication: number
  tick: number
  scope: WorldCommit<unknown>['scope']
  view: string
  quality: 'detail' | 'preview'
}
let generation = 0

/** Numeric inputs consume one WorldCommit. The two larger rasters are addressed
 * by the exact immutable projection of that commit, never by the latest edit. */
export function worldHost<S>(
  device: Device,
  document: Document,
  modules: HostModule[],
  first: WorldCommit<S>,
  windFor: (state: Readonly<S>) => readonly number[],
) {
  const owner = ++generation
  const calls = library({ 'world.scene@1': defineFeature(z.strictObject({}), () => document) })
  const linked = unwrap(
    linkRendering(
      {
        kind: 'rendering.source',
        version: 1,
        id: 'landscape',
        program: { version: 1, compose: [calls.use('world.scene@1', {})] },
        bindings: [{ kind: 'input', source: 'wind', target: 'weather.wind', sample: 'hold' }],
      },
      calls,
      { inputs: { 'weather.wind': wind('weather.wind') }, outputs: { wind: wind('wind') } },
      device.capabilities,
    ),
  )
  const binding = unwrap(
    linked.open<S>({
      scope: first.scope,
      clock: 'sim',
      provider: { read: (c) => ok({ wind: windFor(c.state) }), dispose() {} },
    }),
  )
  unwrap(binding.publish(first))
  const display = unwrap(openPresentation({ id: 'landscape', generation: owner }, binding))
  const journal = new WeakMap<RenderWorld, GroundGrids>()
  const raster = fieldHost({
    rasters: {
      'terrain.heights': ({ world }) => journal.get(world)!.bed,
      'ground.offset': ({ world }) => journal.get(world)!.detail,
    },
  })
  const renderer = createRenderer({ device, modules: [...modules, ...binding.modules, raster] })
  let view: RenderView | undefined,
    seq = 0,
    closed = false,
    busy = false,
    seen: SeenFrame | undefined
  let last = 0
  return {
    seen: () => seen,
    async draw(
      input: DisplayCut<S>,
      cut = false,
      authorize = () => true,
      quality: SeenFrame['quality'] = 'detail',
    ) {
      if (closed || busy) throw Error('pw.busy')
      busy = true
      try {
        const { commit, world, size, camera, grids, publication } = input
        unwrap(binding.publish(commit))
        const pinned = unwrap(binding.pin())
        const projected = pinned.apply(world)
        journal.set(projected, grids)
        if (!view)
          view = await renderer.view({
            id: 'drive',
            world: projected,
            document: linked.document,
            size,
            camera,
          })
        else await view.update({ camera, size })
        if (!authorize() || closed) return
        const time = commit.at / 1e6
        const frame = unwrap(
          await display.render({
            world,
            views: [view],
            seq: ++seq,
            time,
            delta: Math.max(0, time - last),
            cut,
            committedThrough: commit.at,
            authorize,
          }),
        )
        last = time
        await device.idle()
        if (!authorize() || closed) return
        if (
          !view.inspect().execution.submitted ||
          frame.inputTick !== commit.tick ||
          pinned.apply(world) !== projected
        )
          throw Error('pw.incomplete')
        seen = {
          seq,
          device: owner,
          publication,
          tick: commit.tick,
          scope: commit.scope,
          view: 'drive',
          quality,
        }
        return seen
      } finally {
        busy = false
      }
    },
    dispose() {
      if (closed) return
      closed = true
      seen = undefined
      display.dispose()
      view?.dispose()
      renderer.dispose()
      binding.dispose()
    },
  }
}

export { worldAllocations, type WorldAllocations } from './host/budget.js'
