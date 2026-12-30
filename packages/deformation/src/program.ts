import * as animation from 'everlight-engine/animation'
import { attempt, EngineFault, issue, asIssue, type Result } from 'everlight-engine/result'
import type { Geometry } from 'everlight-engine/geometry'
import { take, fail, optionsSchema, linkField, type FieldPorts } from './field.js'
import { applyField } from './offset-surface.js'
import { linkBridge, bridgeSchema } from './bridge.js'
import { immutable, type SiteMap } from './sites.js'

type Inputs = Record<string, unknown>
type Observer = (frame: animation.AnimationSample) => void
const frameToken = Symbol('morph.frame')
export interface MorphSession {
  /** Snapshot all moving external inputs together. Mixing two such snapshots is an error. */
  sample(signals: Inputs): Readonly<Inputs>
  evaluate(signals: Inputs, requested?: readonly string[]): Result<animation.AnimationSample>
  read(): animation.AnimationSample | undefined
  subscribe(listener: Observer): () => void
  dispose(): void
}
export type MorphProvider = animation.AnimationProvider & {
  ports?: FieldPorts
  scope?: ReturnType<typeof animation.animationRevisionScope>
  revision?: string | number
}
export interface MorphPlan {
  source: animation.AnimationSource
  nodes: readonly animation.AnimationNodeTrace[]
  open(assets?: Record<string, animation.AnimationAsset>, bindings?: Inputs): Result<MorphSession>
  explain(): {
    nodes: readonly animation.AnimationNodeTrace[]
    fields: Record<string, ReturnType<ReturnType<typeof linkField>['explain']>>
  }
}
function checkPort(p: animation.AnimationPort) {
  if (p.kind !== 'geometry' || !/^surface\.(bind|skeleton|world)@1$/.test(p.contract ?? ''))
    fail('animation.portMismatch', ['surface'], 'compile')
}
function sameClock(a: animation.AnimationPort, b: animation.AnimationPort, path: string[]) {
  if (a.clock !== b.clock || (a.space && b.space && a.space !== b.space))
    fail('animation.portMismatch', path, 'compile')
}
function at<T>(name: string, read: () => T) {
  try {
    return read()
  } catch (error) {
    const cause = asIssue(error, 'compile', 'morph.field')
    throw new EngineFault(issue(cause.code, { ...cause, phase: 'compile', path: [name, ...cause.path] }))
  }
}

function install(ports?: FieldPorts) {
  const fields = new Map<string, ReturnType<typeof linkField>>()
  const columns = new Map<string, ReturnType<typeof linkField>>()
  const signatures = new Map<string, animation.AnimationPort>()
  const offset = animation.animationOperation(optionsSchema, {
    revision: '1',
    body: { offset: 1, ports: Object.keys(ports ?? {}).sort() },
    sockets: (o) => ({
      surface: { ref: o.surface, path: ['surface'], expect: { kind: 'geometry' } },
      sites: { ref: o.sites, path: ['sites'], expect: { kind: 'sites', contract: 'section@1' } },
      ...Object.fromEntries(
        Object.entries(o.params).map(([k, v]) => [
          'param_' + k,
          {
            ref: v,
            path: ['params', k],
            expect:
              k === 'travel'
                ? { kind: 'vector', contract: 'displacement@1' }
                : k === 'width'
                  ? { kind: 'scalar', unit: 'ratio' }
                  : {},
          },
        ]),
      ),
    }),
    outputs(o, p) {
      checkPort(p.surface)
      for (const [k, v] of Object.entries(p))
        sameClock(p.surface, v, k === 'sites' ? [k] : ['params', k.slice(6)])
      const keys = Object.keys(o.params)
      fields.set(
        o.id,
        at('field', () => linkField(o.field, keys, ports)),
      )
      const d = o.directions
      if (d.kind === 'columns')
        columns.set(
          o.id,
          at('directions', () => linkField(d.field, keys, ports, true)),
        )
      signatures.set(o.id, p.surface)
      return { surface: p.surface }
    },
    evaluate(o, inputs) {
      const g = inputs.surface as Geometry
      const p = signatures.get(o.id)!
      if (
        !g ||
        p.contract !== 'surface.' + g.stage + '@1' ||
        (p.space && g.space !== p.space) ||
        (p.geometry && p.geometry !== g.key)
      )
        fail('animation.stage', ['surface'])
      const values = Object.fromEntries(Object.keys(o.params).map((k) => [k, inputs['param_' + k]]))
      return {
        surface: applyField(
          g,
          inputs.sites as SiteMap,
          values,
          o.directions,
          fields.get(o.id)!,
          columns.get(o.id),
        ),
      }
    },
  })
  const bridge = animation.animationSubgraph(bridgeSchema, {
    revision: '1',
    body: { bridge: 1 },
    sockets: (o) => ({
      lower: { ref: o.lower, path: ['lower'], expect: { kind: 'geometry' } },
      upper: { ref: o.upper, path: ['upper'], expect: { kind: 'geometry' } },
    }),
    recipe(o, p) {
      checkPort(p.lower)
      checkPort(p.upper)
      sameClock(p.lower, p.upper, ['upper'])
      if (p.lower.contract !== p.upper.contract) fail('animation.stage', ['upper'], 'compile')
      const shape = linkBridge(o)
      const child = animation.animationOperation(bridgeSchema, {
        revision: '1',
        body: { bindBridge: 1 },
        sockets: (c) => ({
          lower: { ref: c.lower, path: ['lower'], expect: p.lower },
          upper: { ref: c.upper, path: ['upper'], expect: p.upper },
        }),
        outputs: () => ({ surface: { ...p.lower, geometry: o.id }, lower: p.lower, upper: p.upper }),
        evaluate: (_, values) => shape(values.lower as Geometry, values.upper as Geometry),
      })
      const input = (name: string) => ({
        source: name,
        clock: p[name].clock ?? 'pose',
        contract: p[name].contract!,
      })
      const a = input('lower'),
        b = input('upper')
      const out = (output: string) => ({ from: o.id, output })
      return {
        source: {
          kind: 'animation.source',
          version: 1,
          id: o.id,
          library: 'bridge@1',
          inputs: { lower: a, upper: b },
          program: {
            version: 1,
            compose: [
              {
                use: 'deform.bindBridge@1',
                options: { ...o, lower: { input: 'lower' }, upper: { input: 'upper' } },
              },
            ],
          },
          outputs: { surface: out('surface'), lower: out('lower'), upper: out('upper') },
        },
        provider: {
          library: 'bridge@1',
          inputs: { lower: { declaration: a, port: p.lower }, upper: { declaration: b, port: p.upper } },
          operations: { 'deform.bindBridge@1': child },
        },
      }
    },
  })
  return { fields, operations: { 'morph.offset@1': offset, 'morph.bridge@1': bridge } }
}
function defaults(source: animation.AnimationSource): MorphProvider {
  if (source.library !== 'morph@1') fail('animation.library', ['library'], 'compile')
  const inputs: animation.AnimationProvider['inputs'] = {}
  for (const [k, v] of Object.entries(source.inputs)) {
    if ('asset' in v) fail('animation.input', ['inputs', k], 'compile')
    const port: animation.AnimationPort =
      'unit' in v
        ? { kind: 'scalar', clock: v.clock, unit: v.unit }
        : {
            kind:
              v.contract === 'section@1'
                ? 'sites'
                : v.contract === 'displacement@1'
                  ? 'vector'
                  : 'geometry',
            contract: v.contract,
            clock: v.clock,
          }
    inputs[k] = { declaration: v, port }
  }
  return { library: source.library, inputs, operations: {} }
}
function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  if (
    a instanceof ArrayBuffer ||
    b instanceof ArrayBuffer ||
    ArrayBuffer.isView(a) ||
    ArrayBuffer.isView(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && equal((a as Inputs)[k], (b as Inputs)[k]))
  )
}
function session(bound: animation.BoundAnimation, bindings: Inputs): MorphSession {
  const listeners = new Set<Observer>()
  let current: object | undefined
  let closed = false,
    last: animation.AnimationSample | undefined,
    previous: unknown
  const active = () => {
    if (closed) fail('operation.closed')
  }
  return {
    sample(signals) {
      active()
      const token = {}
      const result = Object.fromEntries(
        Object.entries(signals).map(([key, v]) => [
          key,
          immutable({ [frameToken]: token, value: structuredClone(v) }),
        ]),
      )
      current = token
      return Object.freeze(result)
    },
    evaluate(signals, requested) {
      return attempt(() => {
        active()
        const live: Inputs = {}
        for (const [k, v] of Object.entries(signals)) {
          if (v && typeof v === 'object' && frameToken in v) {
            if (v[frameToken] !== current || !('value' in v)) fail('morph.sampleMismatch', ['inputs', k])
            live[k] = v.value
          } else {
            if (v && typeof v === 'object' && 'sample' in v && 'positions' in v && v.sample !== 0)
              fail('morph.sampleMismatch', ['inputs', k])
            live[k] = v
          }
        }
        const inputs = { ...bindings, ...live }
        const request = { live, requested }
        if (last && equal(previous, request)) return last
        const detached = structuredClone(request)
        const frame = take(bound.evaluate(inputs, requested))
        previous = detached
        last = frame
        for (const listener of [...listeners]) {
          try {
            listener(frame)
          } catch {
            /* A listener cannot roll back the committed frame. */
          }
        }
        return frame
      })
    },
    subscribe(listener) {
      active()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    read() {
      active()
      return last
    },
    dispose() {
      closed = true
      listeners.clear()
      last = undefined
      previous = undefined
      current = undefined
      bindings = {}
    },
  }
}
/**
 * Link an Animation Source once and open independent evaluation sessions.
 * @param document - A version 1 source with matching surface stages, clocks and parameter units.
 * @param provider - Supply custom inputs, operations and pure queries here. The built-in provider accepts morph@1.
 * @returns A plan or a link diagnostic. Each open session retains its last successful frame until disposed.
 */
export function compile(document: unknown, provider?: MorphProvider): Result<MorphPlan> {
  return attempt(
    () => {
      const base = provider ?? defaults(animation.animationSourceSchema.parse(document))
      const { operations, fields } = install(base.ports)
      for (const k of Object.keys(operations))
        if (Object.hasOwn(base.operations, k))
          fail('animation.definitionConflict', ['operations', k], 'compile')
      const library = { ...base, operations: { ...base.operations, ...operations } }
      const linked = take(
        base.scope
          ? base.scope.compile(
              document,
              library,
              base.revision ?? fail('animation.sourceRevision', [], 'compile'),
            )
          : animation.compileAnimationSource(document, library),
      )
      const plan: MorphPlan = {
        source: linked.source,
        nodes: linked.nodes,
        explain: () => ({
          nodes: linked.nodes,
          fields: Object.fromEntries([...fields].map(([id, f]) => [id, f.explain()])),
        }),
        open(assets = {}, bindings = {}) {
          return attempt(() => session(take(linked.bind(assets)), immutable(structuredClone(bindings))))
        },
      }
      return Object.freeze(plan)
    },
    'compile',
    'morph.source',
  )
}
