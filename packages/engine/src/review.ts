/**
 * Check declaration files of any kind and preview their result before using them.
 * @module
 */
import { z } from 'zod'
import { declarationSource, sourceSpanSchema, type Diagnostic, type SourceSpan } from './authoring.js'
import { asIssue, causedBy, EngineFault, issue, type EngineIssue, type SourcePath } from './result.js'
import {
  compileGame,
  expandGame,
  game,
  ref,
  restoreGame,
  type GamePlan,
  type GameInput,
  type Output,
  type Simulation,
} from './composition/index.js'
import { readSave, type Save } from './persistence/index.js'
import { compileScenario, type ScenarioSources } from './scenario.js'
import { defineWorld } from './world.js'
import { compileNetwork, inspectRoom, type RoomSummary } from './network/index.js'
import type { registry as createRegistry, PluginLock } from './plugins/index.js'
import {
  compileDomain,
  compileMeter,
  compileMotion,
  meterSchema,
  motionSource,
} from './domains/index.js'
import { compileStreaming, type StreamSummary } from './streaming/index.js'
import {
  measureKindSchema,
  measureResult,
  quantity,
  quantitySchema,
  type Measure,
  type Quantity,
} from './units/index.js'
import {
  compilePlayhead,
  type PlayheadPlan,
  compileTrack,
  inspectTrack,
  compileClip,
  compileBlendTree,
  inspectBlendTree,
  type BlendPreview,
  type JointPose,
  type ContactSample,
  type ConstraintResult,
  compileSkeleton,
  inspectSkeleton,
  compileRig,
  inspectRig,
  inspectClip,
  type Pose,
  type TrackPreview,
} from './animation/index.js'
import { compileModel } from './modeling/compile.js'
import { openModelSource } from './modeling/evaluate.js'
import { inspectTopology, solidVolume } from './modeling/topology.js'
import { compileField, inspectField, compileSurface, inspectSurface } from './field/index.js'
import { compileSignals, type SignalPlan } from './signals/index.js'
import { compileTrials, until } from './trials/index.js'
import { seconds } from './chrono/units.js'
import { ticks, maxDurationSeconds } from './chrono/ticks.js'
import { compileController } from './physics/index.js'
import {
  reviewMovement,
  traceController,
  type ControllerReview,
  type MoveQuery,
} from './review-controller.js'
export {
  controllerReviewSchema,
  controllerSummarySchema,
  movementSchema,
  collisionSchema,
  traceController,
  type ControllerReview,
  type MoveQuery,
} from './review-controller.js'
import { reviewAudioGraph, type AudioGraphReview } from './review-audio.js'
export { audioGraphReviewSchema, type AudioGraphReview } from './review-audio.js'
import { reviewMusic, reviewVfx, type MusicReview, type VfxReview } from './review-media.js'
export {
  musicReviewSchema,
  vfxReviewSchema,
  type MusicReview,
  type VfxReview,
  type MediaWindow,
} from './review-media.js'

export type DeclarationText = { name: string; format: 'json' | 'yaml'; text: string }
export type ReviewInput = DeclarationText & { plugins?: DeclarationText }
export type ReviewRequest = ReviewInput & {
  through?: number
  driver?: Measure
  controls?: Readonly<Record<string, number>>
  move?: MoveQuery
  traceConstraints?: boolean
}
export type ConstraintInspection = {
  tip: string
  target: string
  result: ConstraintResult
  contact?: ContactSample & { source: SourceSpan }
  after: readonly number[]
  source: SourceSpan
}
const reading = quantitySchema.omit({ kind: true }).extend({ target: z.string().min(1) })
export const partSummarySchema = meterSchema.pick({ id: true, clock: true }).extend({
  analysis: meterSchema.shape.analysis.optional(),
  values: z.array(reading).optional(),
})
export type ReviewFailure = {
  ok: false
  error: EngineIssue
  locations: readonly Diagnostic[]
  document?: 'plugins'
}
export const modelSummarySchema = z.strictObject({
  instances: z.int().nonnegative(),
  prototypes: z.int().nonnegative(),
  parts: z
    .array(
      z.strictObject({
        id: z.string(),
        vertices: z.int(),
        edges: z.int(),
        faces: z.int(),
        volume: z.number(),
        role: z.string().optional(),
      }),
    )
    .optional(),
  selections: z
    .array(
      z.strictObject({
        call: z.string(),
        output: z.string(),
        part: z.string(),
        count: z.int(),
        area: z.number(),
      }),
    )
    .optional(),
})
type Linked = {
  model?: z.infer<typeof modelSummarySchema>
  ok: true
  kind:
    | 'world'
    | 'game'
    | 'scenario'
    | 'domain'
    | 'features'
    | 'network'
    | 'snapshot'
    | 'save'
    | 'room'
    | 'streaming'
    | 'trials'
    | 'measure'
    | 'scalarField'
    | 'surface'
    | 'vfx'
    | 'vfxSequence'
    | 'controller'
    | 'audioGraph'
    | 'music'
    | 'soundtrack'
    | 'track'
    | 'clip'
    | 'blendTree'
    | 'skeleton'
    | 'rig'
    | 'playhead'
    | 'signals'
    | 'meter'
    | 'verticalBody'
    | 'model3d'
    | 'modeling.source'
  entities: number
  rules: number
  plugins?: PluginLock
  save?: Pick<Save, 'slot' | 'id' | 'revision' | 'gameVersion'>
  room?: RoomSummary
  streaming?: StreamSummary
  trials?: { runs: number; signals: number }
  measure?: Quantity
  field?: ReturnType<typeof inspectField>
  surface?: ReturnType<typeof inspectSurface>
  vfx?: VfxReview
  controller?: ControllerReview
  audioGraph?: AudioGraphReview
  music?: MusicReview
  track?: ReturnType<typeof inspectTrack> & { preview?: TrackPreview }
  clip?: ReturnType<typeof inspectClip> & { pose?: Pose }
  blendTree?: ReturnType<typeof inspectBlendTree> & { preview?: BlendPreview }
  skeleton?: ReturnType<typeof inspectSkeleton>
  rig?: ReturnType<typeof inspectRig>
  posture?: {
    pose: JointPose
    sources: readonly SourceSpan[]
    driver?: Quantity
    constraints?: ConstraintInspection[]
  }
  playhead?: {
    id: string
    controls: number
    markers?: number
    state?: {
      position: number
      playing: boolean
      nextMarker?: { index: number; position: number; tick: number }
      recent?: readonly Output[]
    }
  }
  part?: z.infer<typeof partSummarySchema>
  signals?: {
    bindings: number
    clocks: number
    values?: z.infer<typeof reading>[]
  }
}
export type Validation = ReviewFailure | Linked
export type Review = ReviewFailure | (Linked & { time: number; outputs: number; recovered: number })
type Sources = Pick<ScenarioSources, 'features' | 'data'> & {
  registry?: ReturnType<typeof createRegistry>
}
type Source = ReturnType<typeof declarationSource>
const read = ({ name, text, format }: DeclarationText) => declarationSource(text, format, name)

/** Preview and static inspection share parsing, registration, linking, and
 * diagnostic origin tracking. Only preview dispatches scheduled game actions.
 * Each call owns its observers and releases the run on every return path. */
export function reviewer({ features: defaults, data, registry }: Sources = {}) {
  function check(input: ReviewInput | Source, execute: false): Validation
  function check(input: ReviewRequest, execute: true, through?: number): Review
  function check(
    input: ReviewRequest | Source,
    execute: boolean,
    through?: number,
  ): Validation | Review {
    let features = defaults
    let lock: PluginLock | undefined
    if ('plugins' in input && input.plugins) {
      const file = read(input.plugins)
      const rejected = (error: EngineIssue): ReviewFailure => ({
        ok: false,
        error,
        document: 'plugins',
        locations: file.diagnose(error),
      })
      const selection = file.read()
      if (!selection.ok) return rejected(selection.error)
      if (!registry)
        return rejected(
          issue('review.registry', { phase: 'compile', message: '플러그인 목록이 필요합니다.' }),
        )
      const linked = registry.resolve(selection.value)
      if (!linked.ok) return rejected(linked.error)
      features = linked.value.features
      lock = linked.value.lock
    }
    const source = 'read' in input ? input : read(input)
    let wiring: SignalPlan | undefined
    let playhead: Linked['playhead']
    let playback: PlayheadPlan | undefined
    let part: Linked['part']
    let withSurface = false
    let links: SignalPlan['links'] | undefined
    const failure = (error: EngineIssue): ReviewFailure => ({
      ok: false,
      error,
      locations: wiring ? source.diagnoseWith(wiring.sourcePath)(error) : source.diagnose(error),
    })
    const result = source.read()
    if (!result.ok) return failure(result.error)
    const doc = result.value
    if (lock && !(doc && typeof doc === 'object' && 'compose' in doc))
      return failure(
        issue('review.target', {
          phase: 'validation',
          message: '선택한 플러그인을 사용하려면 compose가 있는 선언을 열어 주세요.',
        }),
      )
    const object = doc && typeof doc === 'object' ? doc : undefined
    const tag = object && 'kind' in object ? object.kind : undefined
    // Media can finish a final fade or burst after the last scheduled event.
    const limit =
      tag === 'soundtrack' || tag === 'vfxSequence' ? 2 * maxDurationSeconds : maxDurationSeconds
    if (
      execute &&
      through !== undefined &&
      (!Number.isFinite(through) || through < 0 || through > limit)
    )
      return failure(
        issue('review.time', {
          phase: 'validation',
          message:
            '검사 시각은 0초에서 ' +
            (limit === maxDurationSeconds ? '86,400' : '172,800') +
            '초 사이로 지정하세요.',
        }),
      )
    let outputs = 0,
      recovered = 0
    const recent: Output[] = []
    const observers = {
      onEmit: (output: Output) => {
        outputs++
        if (playhead?.markers) {
          if (recent.length === 8) recent.shift()
          recent.push(output)
        }
      },
      onError: () => recovered++,
    }
    function inspect(
      run: Simulation,
      kind: Linked['kind'],
      time: number,
      save?: Save,
    ): Validation | Review {
      try {
        const linked: Linked = {
          ok: true,
          kind,
          entities: run.ir.entities.length,
          rules: run.graph.rules.length,
          ...(lock && { plugins: lock }),
          ...(part && { part }),
          ...(playhead && { playhead }),
          ...(links && {
            signals: {
              bindings: links.length,
              clocks: new Set(links.map((x) => x.rule)).size,
            },
          }),
          ...(save && {
            save: {
              id: save.id,
              slot: save.slot,
              gameVersion: save.gameVersion,
              revision: save.revision,
            },
          }),
        }
        if (!execute) return linked
        const step = run.tryAdvanceTo(time)
        if (!step.ok) return failure(step.error)
        if (playhead) {
          playhead.state = {
            position: run.read(ref(playhead.id, 'position')),
            playing: run.read(ref(playhead.id, 'playing')) === 1,
          }
          if (playback?.ir.markers) {
            playhead.state.recent = recent
            const queue = run.timerQueue()
            if (!queue.ok) return failure(queue.error)
            // The queue includes future controls. Resolve only the first
            // actual marker, even after a silent seek past other marks.
            const origins = new Map(run.graph.rules.map((row) => [row.id, row.path]))
            for (const timer of queue.value) {
              const [kind, index] = playback.sourcePath(origins.get(timer.rule)!)
              if (kind !== 'markers' || typeof index !== 'number') continue
              playhead.state.nextMarker = {
                index,
                position: ticks(playback.ir.markers[index].at),
                tick: timer.due,
              }
              break
            }
          }
        }
        if (part) {
          const { id } = part
          const read = (key: string, unit: Quantity['unit']) => ({
            target: id + '.' + key,
            value: run.read(ref(id, key)),
            unit,
          })
          part.values = part.analysis
            ? [read('amplitude', 'normalized')]
            : [read('height', 'm'), read('velocity', 'm/s'), read('gravity', 'm/s2')]
          if (withSurface) part.values.push(read('floor', 'm'), read('grounded', 'normalized'))
        }
        if (links && linked.signals) {
          linked.signals.values = links.slice(0, 8).map(({ target, output }) => {
            // Component and entity IDs exclude the address separator.
            const [entity, component] = target.split('.')
            return { target, value: run.read(ref(entity, component)), unit: output.unit }
          })
        }
        return { ...linked, time: run.time, outputs, recovered }
      } finally {
        run.dispose()
      }
    }
    try {
      const control = execute && 'driver' in input ? input.driver : undefined
      const invalidDriver = (): ReviewFailure => ({
        ok: false,
        locations: [],
        error: issue('review.driver', { kind: 'rejection', phase: 'validation', path: ['driver'] }),
      })
      if (control !== undefined && tag !== 'rig') return invalidDriver()
      const span = (path: SourcePath) => {
        const entry = source.span(path)
        if (!entry.ok) throw new EngineFault(entry.error)
        return entry.value
      }
      const move = execute && 'move' in input ? input.move : undefined
      if (move !== undefined && tag !== 'controller')
        return {
          ok: false,
          locations: [],
          error: issue('review.move', { kind: 'rejection', phase: 'validation', path: ['move'] }),
        }
      const levels = execute && 'controls' in input ? input.controls : undefined
      if (tag === 'audioGraph') {
        const graph = reviewAudioGraph(doc, span, levels)
        if (!graph.ok) return { ok: false, error: graph.error, locations: [] }
        const linked: Linked = { ok: true, kind: tag, entities: 0, rules: 0, audioGraph: graph.value }
        return execute ? { ...linked, time: 0, outputs: 0, recovered: 0 } : linked
      }
      if (levels !== undefined)
        return {
          ok: false,
          locations: [],
          error: issue('review.controls', {
            kind: 'rejection',
            phase: 'validation',
            path: ['controls'],
          }),
        }
      if (tag === 'model3d' || tag === 'modeling.source') {
        const linked: Linked = { ok: true, kind: tag, entities: 0, rules: 0 }
        if (tag === 'model3d') {
          const model = compileModel(doc)
          linked.model = { instances: model.instances.length, prototypes: model.shapes.length }
        } else {
          const result = openModelSource(doc)
          if (!result.ok) return failure(result.error)
          const { parts, selections } = result.value
          linked.model = {
            instances: parts.length,
            prototypes: new Set(parts.map((part) => part.solid)).size,
            parts: parts.map(({ id, solid, role }) => {
              const { vertices, edges, faces } = inspectTopology(solid)
              return {
                id,
                vertices: vertices.length,
                edges: edges.length,
                faces: faces.length,
                volume: solidVolume(solid),
                ...(role && { role }),
              }
            }),
            selections: selections.map(({ call, output, selection }) => ({
              call,
              output,
              part: selection.owner.id,
              count: selection.faces.length,
              area: selection.area,
            })),
          }
        }
        return execute ? { ...linked, time: 0, outputs: 0, recovered: 0 } : linked
      }
      if (tag === 'controller') {
        const plan = compileController(doc)
        const movement = move === undefined ? undefined : reviewMovement(plan, move)
        if (movement && !movement.ok) {
          const { error } = movement
          const origin = sourceSpanSchema.shape.source.safeParse(error.context.source)
          const locations =
            origin.success &&
            (error.code === 'controller.overlap' || error.code === 'controller.precision')
              ? source.diagnoseWith(() => origin.data)(error)
              : []
          return { ok: false, error, locations }
        }
        const controller = traceController(plan, span, movement?.value)
        const linked: Linked = { ok: true, kind: tag, entities: 0, rules: 0, controller }
        return execute ? { ...linked, time: 0, outputs: 0, recovered: 0 } : linked
      }
      if (tag === 'music' || tag === 'soundtrack' || tag === 'vfx' || tag === 'vfxSequence') {
        const time = ticks(through ?? 0) / 1e6
        const sample = execute ? time : undefined
        const report =
          tag === 'music' || tag === 'soundtrack'
            ? { music: reviewMusic(tag, doc, span, sample) }
            : { vfx: reviewVfx(tag, doc, span, sample) }
        const linked: Linked = { ok: true, kind: tag, entities: 0, rules: 0, ...report }
        return execute ? { ...linked, time, outputs: 0, recovered: 0 } : linked
      }
      if (tag === 'skeleton' || tag === 'rig') {
        const plan = tag === 'rig' ? compileRig(doc) : compileSkeleton(doc)
        const linked: Linked = {
          ok: true,
          kind: tag,
          entities: 0,
          rules: 0,
          ...('bindings' in plan ? { rig: inspectRig(plan) } : { skeleton: inspectSkeleton(plan) }),
        }
        if (!execute) return linked
        const prefix = tag === 'rig' ? ['skeleton'] : []
        const time = tag === 'rig' ? Math.round((through ?? 0) * 1e6) / 1e6 : 0
        let pose = plan.rest
        let constraints: ConstraintInspection[] | undefined
        let driver: Quantity | undefined
        if ('bindings' in plan) {
          if (!plan.driver && control !== undefined) return invalidDriver()
          if (plan.driver) {
            const selected = measureResult(
              control === undefined ? quantity(plan.driver.unit, plan.driver.stops[0]) : control,
            )
            if (!selected.ok)
              return {
                ok: false,
                locations: [],
                error: { ...selected.error, path: ['driver', ...selected.error.path] },
              }
            driver = selected.value
          }
          const frame =
            'traceConstraints' in input && input.traceConstraints && plan.constraints.length
              ? plan.trace(time, driver)
              : plan.read(time, driver)
          if (!frame.ok)
            return frame.error.path[0] === 'driver'
              ? { ok: false, locations: [], error: frame.error }
              : failure(frame.error)
          if ('constraints' in frame.value) {
            pose = frame.value.pose
            const contacts = new Map(frame.value.contacts?.map((c) => [c.index, c]))
            constraints = frame.value.constraints.map((result, i) => {
              const contact = contacts.get(result.index)
              const declaration = plan.ir.constraints![result.index]
              return {
                tip: declaration.chain.tip,
                target: declaration.target,
                result,
                after: plan.constraints[i].after,
                source: span(['constraints', result.index, 'target']),
                ...(contact && {
                  contact: {
                    ...contact,
                    source: span(['constraints', result.index, 'projection', 'clearance']),
                  },
                }),
              }
            })
          } else pose = frame.value
        }
        const joints = 'bindings' in plan ? plan.ir.skeleton.joints : plan.ir.joints
        const sources = joints.map((_, i) => span([...prefix, 'joints', i, 'id']))
        return {
          ...linked,
          time,
          outputs: 0,
          recovered: 0,
          posture: { pose, sources, ...(driver && { driver }), ...(constraints && { constraints }) },
        }
      }
      if (tag === 'blendTree') {
        const plan = compileBlendTree(doc)
        const blendTree = inspectBlendTree(plan)
        const linked: Linked = { ok: true, kind: 'blendTree', entities: 0, rules: 0, blendTree }
        if (!execute) return linked
        const time = Math.round((through ?? 0) * 1e6) / 1e6
        const preview = plan.preview(time)
        if (!preview.ok) return failure(preview.error)
        return {
          ...linked,
          time,
          outputs: 0,
          recovered: 0,
          blendTree: { ...blendTree, preview: preview.value },
        }
      }
      if (tag === 'clip') {
        const plan = compileClip(doc)
        const clip = inspectClip(plan)
        const linked: Linked = { ok: true, kind: 'clip', entities: 0, rules: 0, clip }
        if (!execute) return linked
        const time = Math.round((through ?? 0) * 1e6) / 1e6
        const pose = plan.read(time)
        if (!pose.ok) return failure(pose.error)
        return { ...linked, time, outputs: 0, recovered: 0, clip: { ...clip, pose: pose.value } }
      }
      if (tag === 'track') {
        const plan = compileTrack(doc)
        const track = inspectTrack(plan)
        const linked: Linked = { ok: true, kind: 'track', entities: 0, rules: 0, track }
        if (!execute) return linked
        const time = Math.round((through ?? 0) * 1e6) / 1e6
        const preview = plan.preview(time)
        if (!preview.ok) return failure(preview.error)
        return { ...linked, time, outputs: 0, recovered: 0, track: { ...track, preview: preview.value } }
      }
      if (tag === 'scalarField' || tag === 'surface') {
        const report =
          tag === 'surface'
            ? { surface: inspectSurface(compileSurface(doc)) }
            : { field: inspectField(compileField(doc)) }
        const linked: Linked = { ok: true, kind: tag, entities: 0, rules: 0, ...report }
        return execute ? { ...linked, time: 0, outputs: 0, recovered: 0 } : linked
      }
      if (measureKindSchema.safeParse(tag).success) {
        const result = measureResult(doc)
        if (!result.ok) return failure(result.error)
        const linked: Linked = {
          ok: true,
          kind: 'measure',
          entities: 0,
          rules: 0,
          measure: result.value,
        }
        return execute ? { ...linked, time: 0, outputs: 0, recovered: 0 } : linked
      }
      if (tag === 'streaming') {
        const report = compileStreaming(doc).inspect(execute ? (through ?? 0) : undefined)
        if (!report.ok) return failure(report.error)
        const { streaming, entities, rules } = report.value
        return execute
          ? { ok: true, kind: 'streaming', ...report.value }
          : { ok: true, kind: 'streaming', streaming, entities, rules }
      }
      if (tag === 'trials') {
        const plan = compileTrials(through === undefined ? doc : until(seconds(through))(doc))
        const linked: Linked = {
          ok: true,
          kind: 'trials',
          entities: plan.game.ir.entities.length,
          rules: plan.game.graph.rules.length,
          trials: { runs: plan.ir.runs.length, signals: plan.ir.signals.length },
        }
        if (!execute) return linked
        const report = plan.run()
        if (!report.ok) return failure(report.error)
        let time = 0
        for (const [i, { id, result }] of report.value.entries()) {
          if (!result.ok) return failure(result.error)
          const row = result.value
          time = Math.max(time, row.ticks.at(-1)! / 1e6)
          for (const event of row.events) {
            if (event.kind === 'output') outputs++
            if (event.kind !== 'error') continue
            if (event.handling === 'handled') {
              recovered++
              continue
            }
            const { error, frame } = event
            const path: (string | number)[] = ['runs', i]
            if (error.context.source === 'input' && row.cursors[frame] > 0)
              path.push('recording', 'inputs', row.cursors[frame] - 1)
            return failure(
              causedBy(
                issue('trial.unhandled', {
                  phase: error.phase,
                  kind: error.kind,
                  path,
                  context: { trial: id, frame, tick: row.ticks[frame] },
                  message: '실험 ' + id + '에서 처리되지 않은 오류가 발생했습니다.',
                }),
                error,
              ),
            )
          }
          if (!row.complete) return failure(issue('trial.stopped', { path: ['runs', i] }))
        }
        return { ...linked, time, outputs, recovered }
      }
      if (tag === 'everlight.room') {
        const report = inspectRoom(doc, execute ? through : undefined)
        if (!report.ok) return failure(report.error)
        const { room, entities, rules } = report.value
        return execute
          ? { ok: true, kind: 'room', ...report.value }
          : { ok: true, kind: 'room', room, entities, rules }
      }
      if (tag === 'everlight.save' || tag === 'everlight.snapshot') {
        const saved = tag === 'everlight.save' ? readSave(doc) : undefined
        const run = restoreGame(saved?.snapshot ?? doc, observers)
        return inspect(run, saved ? 'save' : 'snapshot', through ?? run.time, saved)
      }
      let plan: GamePlan,
        kind: Linked['kind'] = 'game',
        seed = 0
      let inputs: GameInput[] = []
      if (tag === 'scenario') {
        kind = 'scenario'
        const compiled = compileScenario(doc, { features, data, traceSource: source.trace })
        plan = compiled.plan
        links = compiled.links
        seed = compiled.ir.seed
        inputs = compiled.ir.inputs
      } else if (object && 'terrain' in object) {
        kind = 'world'
        const world = defineWorld(doc)
        seed = world.seed
        const score = world.simulation
        if (!score || score.enabled === false) {
          const idle: Linked = { ok: true, kind, entities: 0, rules: 0 }
          return execute ? { ...idle, time: 0, outputs: 0, recovered: 0 } : idle
        }
        plan = compileGame(score.game)
        inputs = score.inputs ?? []
      } else if (tag === 'playhead') {
        const compiled = compilePlayhead(doc)
        playback = compiled
        kind = 'playhead'
        playhead = {
          id: compiled.ir.id,
          controls: compiled.ir.controls.length,
          ...(compiled.ir.markers && { markers: compiled.ir.markers.length }),
        }
        source.trace('entities', 0, ['id'], compiled.sourcePath)
        plan = compileGame(game(compiled.entity))
      } else if (tag === 'meter' || tag === 'verticalBody') {
        const compiled = tag === 'meter' ? compileMeter(doc) : compileMotion(doc)
        const { ir } = compiled
        kind = ir.kind
        part = { id: ir.id, clock: ir.clock, ...(ir.kind === 'meter' && { analysis: ir.analysis }) }
        if (ir.kind === 'verticalBody') {
          withSurface = ir.floor !== undefined
          source.trace('entities', 0, ['id'], motionSource)
        }
        plan = compileGame(game(compiled.entity))
      } else if (tag === 'signals') {
        kind = 'signals'
        wiring = compileSignals(doc)
        links = wiring.links
        plan = wiring.game
      } else if (tag === 'domain') {
        kind = 'domain'
        plan = compileDomain(doc).game
      } else if (tag === 'network') {
        kind = 'network'
        plan = compileNetwork(doc).game
      } else if (object && 'compose' in object) {
        kind = 'features'
        if (!features) return failure(issue('review.features', { phase: 'compile', path: ['compose'] }))
        plan = compileGame(expandGame(features, doc, source.trace))
      } else plan = compileGame(doc)
      const time = through ?? inputs.at(-1)?.at ?? 0
      if (execute) plan.checkDuration(time)
      return inspect(plan.prepare({ inputs, seed, ...observers }), kind, time)
    } catch (e) {
      return failure(asIssue(e, 'compile', 'review.invalid'))
    }
  }
  return Object.freeze({
    validate: (request: ReviewInput | Source) => check(request, false),
    preview: (request: ReviewRequest) => check(request, true, request.through),
  })
}
