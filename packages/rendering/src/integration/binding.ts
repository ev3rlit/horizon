import {
  attempt,
  EngineFault,
  type FieldPlan,
  type Result,
  type Scope,
  type Stamp,
  type WorldCommit,
} from '../engine'
import { fieldHost } from '../features/field/host'
import { createRaster, squareSpacing, type Raster } from '../features/field/raster'
import { groundPublication } from '../features/terrain/window'
import type { HostModule, RenderWorld } from '../host'
import { prepareDelta, sceneVersion, type SceneUpdate } from '../scene/changes'
import { freeze, same } from '../ir/data'
import { fail } from '../ir/fault'
import { checkBindings, validateBoundValue, type RenderPort, type RenderPorts } from '../ir/semantics'
import { compileSource, type RenderingSource, type RenderingLibrary } from '../ir/source'
import type { Capabilities } from '../ir/types'

type Value = number | readonly number[]
export type PublishedInputs = Readonly<{ stamp: Stamp; tick: number }>
export type FrameInputs = PublishedInputs &
  Readonly<{
    values: Readonly<Record<string, Value>>
    /** Read an isolated copy of a grid. */
    raster(id: string): Raster
    /** Bind this exact cut to a render world, without mutating the caller's world. */
    apply(world: RenderWorld, change?: SceneUpdate): RenderWorld
  }>
export type OutputProvider<S> = Readonly<{
  read(commit: WorldCommit<S>): Result<Readonly<Record<string, Value | FieldPlan>>>
  dispose(): void
}>
export type WorldBinding<S> = Readonly<{
  modules: readonly HostModule[]
  /** Publish a single complete set of inputs for a committed world. */
  publish(commit: WorldCommit<S>): Result<PublishedInputs>
  /** Keep this cut alive until all references to its views are released. */
  pin(): Result<FrameInputs>
  dispose(): void
}>
export type BindingOptions<S> = Readonly<{
  scope: Scope
  clock: string
  provider: OutputProvider<S>
  bindings: RenderingSource['bindings']
  ports: RenderPorts
}>

function take<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

/** Convert a complete metre-space Field to the one-channel full precision raster contract. */
export function fieldRaster(field: FieldPlan, contract: RenderPort): Result<Raster> {
  return attempt(
    () => {
      const { ir } = field
      const { x, z, space } = ir.lattice
      const spacing = squareSpacing(ir.lattice)
      const { range } = contract.port
      if (
        space.unit !== 'm' ||
        !same(contract.domain, { space, axes: ['x', 'z'] }) ||
        spacing === null ||
        ir.filter !== 'linear' ||
        ir.edge !== 'clamp' ||
        ir.window ||
        ir.padding ||
        contract.components.length !== 1 ||
        ir.unit !== range.unit ||
        field.bounds.min < range.min ||
        field.bounds.max > range.max ||
        ir.values.length !== x.count * z.count
      )
        fail(
          'fieldContract',
          [contract.id],
          'A direct raster needs the entire matching linear, clamped, square lattice.',
        )
      const data = Float32Array.from(ir.values)
      if (!data.every(Number.isFinite))
        fail('fieldRange', [contract.id], 'A raster sample overflows float32.')
      return createRaster({ columns: x.count, rows: z.count, spacing, origin: [x.min, z.min] }, data, 1)
    },
    'runtime',
    'render.field',
  )
}

/** Own the binding per world generation. A failed projection cannot replace any part of the last cut. */
export function createWorldBinding<S>(options: BindingOptions<S>): Result<WorldBinding<S>> {
  return openBinding(options)
}

type RasterLimit = Readonly<{ width: number; height: number }>
function openBinding<S>(
  options: BindingOptions<S>,
  limits?: ReadonlyMap<string, RasterLimit>,
  checkGrids?: (grids: ReadonlyMap<string, Raster>) => void,
): Result<WorldBinding<S>> {
  return attempt(
    () => {
      const { provider, clock } = options
      const scope = freeze({ ...options.scope })
      const bindings = freeze(structuredClone(options.bindings))
      const ports = freeze(structuredClone(options.ports))
      take(checkBindings(bindings, ports))
      for (const { source } of bindings) {
        const cadence = ports.outputs[source].port.clock
        if (clock !== (typeof cadence === 'string' ? cadence : cadence.id))
          fail('clock', [source], 'A publication must use its producer clock.')
      }
      type Bundle = { frame: FrameInputs; rasters: Map<string, Raster> }
      // A producer revision alone collides when the source world is restored.
      let serial = 0
      let published: Bundle | undefined
      let latest: WorldCommit<S> | undefined
      let active = new WeakMap<RenderWorld, Bundle & { source: RenderWorld }>()
      let disposed = false,
        busy = false
      const used = (world: RenderWorld) => {
        const cut = active.get(world)
        if (!cut || disposed)
          fail('missingInput', ['world', world.id], 'No pinned inputs for this world generation.')
        return cut
      }
      const numbers: HostModule = {
        id: 'published',
        inputs: Object.fromEntries(
          bindings
            .filter((b) => b.kind === 'input')
            .map(({ target }) => [target, ({ world }) => used(world).frame.values[target]]),
        ),
      }
      const rasters = bindings.filter((b) => b.kind === 'raster')
      const converted = new WeakMap<FieldPlan, Map<string, Raster>>()
      const modules: HostModule[] = [numbers]
      if (rasters.length)
        modules.push(
          fieldHost({
            rasters: Object.fromEntries(
              rasters.map(({ target }) => [target, ({ world }) => used(world).rasters.get(target)!]),
            ),
          }),
        )
      function build(commit: WorldCommit<S>): Bundle {
        const outputs = take(provider.read(commit))
        const values: Record<string, Value> = Object.create(null)
        const grids = new Map<string, Raster>()
        for (const { source, target, kind } of bindings) {
          const raw = outputs[source],
            port = ports.outputs[source]
          if (!Object.hasOwn(outputs, source) || raw == null)
            fail('missingInput', [source], 'Required output is not ready.')
          if (typeof raw === 'object' && 'ir' in raw) {
            if (kind !== 'raster') fail('inputKind', [target], 'Expected a numeric input.')
            const limit = limits?.get(target)
            if (limit && (raw.lattice.x.count > limit.width || raw.lattice.z.count > limit.height))
              fail(
                'fieldContract',
                [target],
                'The lattice exceeds the declared texture bounds.',
                {
                  source,
                  target,
                  width: raw.lattice.x.count,
                  height: raw.lattice.z.count,
                  limit,
                },
                'runtime',
              )
            let variants = converted.get(raw)
            if (!variants) converted.set(raw, (variants = new Map()))
            let grid = variants.get(source)
            if (!grid) variants.set(source, (grid = take(fieldRaster(raw, port))))
            grids.set(target, grid)
          } else {
            if (kind !== 'input') fail('inputKind', [target], 'Expected a field.')
            // checkBindings checked our detached, frozen port at open. Only the value changes.
            validateBoundValue(port, raw)
            values[target] = typeof raw === 'number' ? raw : Object.freeze([...raw])
          }
        }
        checkGrids?.(grids)
        const stamp = freeze({
          scope,
          clock,
          at: commit.at,
          revision: (published?.frame.stamp.revision ?? 0) + 1,
          source: ['published'],
        })
        const projected = new WeakMap<RenderWorld, RenderWorld>()
        const applied = new WeakMap<RenderWorld, WeakMap<SceneUpdate, RenderWorld>>()
        const frame: FrameInputs = Object.freeze({
          stamp,
          tick: commit.tick,
          values: Object.freeze(values),
          raster(id: string) {
            const grid = grids.get(id)
            if (!grid) fail('missingInput', [id], 'Unknown published raster.')
            return createRaster({ ...grid, origin: [...grid.origin] }, grid.data.slice(), 1)
          },
          apply(base: RenderWorld, change?: SceneUpdate) {
            if (disposed) fail('disposed', [], 'World binding is disposed.')
            if (change) {
              if (!same(change.version.publication, stamp))
                fail(
                  'staleInput',
                  ['sceneUpdate', 'publication'],
                  'A bound scene update must name the pinned producer stamp.',
                )
              const parent = active.get(base)?.source ?? base
              const prior = applied.get(parent)?.get(change)
              if (prior) return prior
              const world = frame.apply(prepareDelta(parent, change))
              let entries = applied.get(parent)
              if (!entries) applied.set(parent, (entries = new WeakMap()))
              entries.set(change, world)
              return world
            }
            const published = sceneVersion(base)?.publication
            if (published && !same(published, stamp))
              fail(
                'staleInput',
                ['world', 'publication'],
                'The scene belongs to a different producer stamp.',
              )
            const prior = projected.get(base)
            if (prior) return prior
            const table = base.deformations
            if (
              table &&
              (table.scope !== scope.id ||
                table.generation !== scope.generation ||
                table.at !== stamp.at ||
                table.tick !== frame.tick)
            )
              fail(
                'staleInput',
                ['deformations'],
                'The surface and the pinned producer must belong to the same commit.',
              )
            for (const key of Object.keys(values))
              if (Object.hasOwn(base.environment, key))
                fail('inputConflict', ['environment', key], 'The binding owns this input.')
            const world = {
              ...base,
              id: JSON.stringify([base.id, scope.id, scope.generation]),
              revision: ++serial,
            }
            projected.set(base, world)
            active.set(world, { frame, rasters: grids, source: base })
            return world
          },
        })
        return { frame, rasters: grids }
      }
      return {
        modules,
        publish(commit) {
          return attempt(
            () => {
              if (disposed || busy || !same(commit.scope, scope))
                fail('generation', [], 'Wrong generation or closed publication.')
              if (
                !Number.isSafeInteger(commit.at) ||
                commit.at < 0 ||
                !Number.isSafeInteger(commit.tick) ||
                commit.tick < 0 ||
                (latest && (commit.tick < latest.tick || commit.at < latest.at))
              )
                fail('staleInput', [], 'Committed inputs must be monotonic.')
              if (latest?.tick === commit.tick) {
                if (!same(latest, commit)) fail('inputConflict', [], 'Conflicting data for one commit.')
                return published!.frame
              }
              busy = true
              try {
                const next = build(commit)
                latest = commit
                published = next
                return next.frame
              } finally {
                busy = false
              }
            },
            'runtime',
            'render.publication',
          )
        },
        pin: () =>
          attempt(
            () =>
              published?.frame ??
              fail('missingInput', [], 'Waiting for the first complete input bundle.'),
          ),
        dispose() {
          if (disposed) return
          if (busy) fail('busy', [], 'Cannot dispose during publication.')
          disposed = true
          published = latest = undefined
          active = new WeakMap()
          provider.dispose()
        },
      }
    },
    'compile',
    'render.binding',
  )
}

/** Link a checked source and its output contract once, then open one provider per world. */
export function linkRendering(
  source: unknown,
  library: RenderingLibrary,
  ports: RenderPorts,
  capabilities: Capabilities,
) {
  return attempt(
    () => {
      const checked = freeze(structuredClone(ports))
      const compiled = take(compileSource(source, library, capabilities, checked))
      const limits = new Map<string, RasterLimit>()
      for (const binding of compiled.source.bindings) {
        if (binding.kind !== 'raster') continue
        const texture = compiled.plan.resources.find((r) => r.resource.id === binding.target)?.resource
        if (
          !texture ||
          texture.kind !== 'texture' ||
          texture.format !== 'r32float' ||
          texture.size.kind !== 'fixed' ||
          texture.lifetime.kind !== 'external' ||
          texture.lifetime.scope !== 'world' ||
          (texture.shape ?? '2d') !== '2d'
        )
          fail(
            'fieldContract',
            [binding.target],
            'A bound field requires a bounded, external r32float texture owned by the world.',
          )
        limits.set(binding.target, texture.size)
      }
      const checkGrids = groundPublication(compiled.plan.document, limits, checked)
      return Object.freeze({
        ...compiled,
        open: <S>(options: Pick<BindingOptions<S>, 'clock' | 'scope' | 'provider'>) =>
          openBinding(
            { ...options, bindings: compiled.source.bindings, ports: checked },
            limits,
            checkGrids,
          ),
      })
    },
    'compile',
    'render.link',
  )
}
