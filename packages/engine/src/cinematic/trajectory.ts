/** View-local rig integration. No renderer, game effects or live updates are run while recovering a pose. */
import {
  evaluate,
  orthographic,
  perspective,
  type Observation as Subject,
  type RigState,
} from '../camera/index.js'
import { stepRig, type RigSample } from '../camera/step.js'
import { rescale } from '../sequence/index.js'
import type { Plan } from './plan.js'
import type { DisplayRequest, PresentationOptions } from './render.js'
import { sameReference, type Candidate, type Trace } from './session.js'
import { digest, snapshot } from './data.js'
import { fail, ok, type Result } from './result.js'

type Input = Pick<DisplayRequest, 'aspect' | 'control'>
type Closed = Readonly<{ trace: Trace; sample: RigSample; state: RigState }>
export type Proposal = { state: RigState; accept(): void }

function sampleAt(c: Candidate, input: Input, subject: Subject, seed: number): RigSample {
  const {
    definition: { body },
    section: {
      span: [from, to],
    },
  } = c.selection
  const lens =
    'heightM' in body
      ? orthographic(c.ports['lens.heightM'] ?? body.heightM, body.nearM, body.farM)
      : perspective(c.ports['lens.verticalRad'] ?? body.verticalRad, body.nearM, body.farM)
  return {
    rig: { ...body, lens, seed, scope: JSON.stringify([c.trace.view, c.trace.rig]) },
    observation: subject,
    controls: { ...input.control, aspect: input.aspect, progress: (c.trace.frame - from) / (to - from) },
  }
}

/** Integrate only closed inputs. A displacement belongs to its own sample, never to any held substep. */
function step(plan: Plan, current: RigSample, trace: Trace, previous?: Closed): Result<Closed> {
  const tick = rescale(trace.frame, plan.scene.clock.rate, [120, 1], 'floor')
  let state = previous?.state
  if (previous && state) {
    const held: RigSample = {
      ...previous.sample,
      controls: { ...previous.sample.controls, mouseRad: [0, 0] },
    }
    if (tick < state.seq) return fail('clock')
    for (let i = state.seq + 1; i < tick; i++) {
      const next = stepRig(held, i, state)
      if (!next.ok) return next
      state = next.value
    }
  }
  const pose = stepRig(current, tick, state)
  return pose.ok ? ok({ trace, sample: current, state: pose.value }) : pose
}

/** Stage a trajectory separately from temporal rendering history. Adopt checkpoints only after submission. */
export function trajectory(
  plan: Plan,
  options: PresentationOptions,
  resolve: (c: Candidate) => Result<Subject>,
) {
  const { readFrame, grant, view, use, source } = options
  const replay = {
    grant,
    view,
    use,
    source,
    scope: snapshot(options.scope),
    producerRate: snapshot(options.producerRate),
    contracts: snapshot(plan.scene.roles),
  }
  const starts = new Map<string, number>()
  let start = 0
  for (const [index, section] of plan.scene.sections.entries()) {
    if (section.entry !== 'continuous' || section.rig !== plan.scene.sections[index - 1]?.rig)
      start = section.span[0]
    starts.set(section.id, start)
  }
  let latest: Closed | undefined
  const points = new Map<number, Closed>()
  function reset() {
    latest = undefined
    points.clear()
  }
  function prepare(c: Candidate, input: Input): Result<Proposal> {
    const subject = resolve(c)
    if (!subject.ok) return subject
    const {
      trace,
      selection: {
        section,
        definition: { body },
      },
    } = c
    const stateful = body.damping > 0 || !!body.shakeM
    const sample = sampleAt(c, input, subject.value, plan.scene.seed)
    const current = stateful ? snapshot(sample) : sample
    const first = starts.get(section.id)!
    const compatible = (other: Trace) =>
      sameReference(other, c.observation) && starts.get(other.section) === first
    const same = latest && compatible(latest.trace)
    const seeking =
      trace.intent === 'seek' ||
      trace.intent === 'resume' ||
      (latest && trace.frame < latest.trace.frame)
    const made: Closed[] = []
    let previous = same && !seeking ? latest : undefined
    if (stateful) {
      // A temporal cut need not erase a compatible, committed rig state. If
      // a new input replaced the destination, replay from strictly before it.
      if (
        same &&
        latest &&
        seeking &&
        (latest.trace.frame < trace.frame ||
          (latest.trace.frame === trace.frame && digest(latest.sample) === digest(current)))
      )
        previous = latest
      if (same && !previous) {
        for (const point of points.values())
          if (point.trace.frame < trace.frame && (!previous || point.trace.frame > previous.trace.frame))
            previous = point
      }
      const from = previous ? previous.trace.frame + 1 : first
      if (from < trace.frame) {
        if (!readFrame) return fail('missing', ['readFrame', from])
        // A private session applies the same source, clock and grant checks. A
        // resume turn has neither marker crossings nor gameplay capabilities.
        const history = plan.open(replay)
        if (!history.ok) return history
        try {
          for (let frame = from; frame < trace.frame; frame++) {
            const read = readFrame(frame)
            if (!read.ok) return read
            const row = history.value.prepare({
              frame,
              seq: frame,
              intent: 'resume',
              observation: read.value.observation,
            })
            if (!row.ok) return row
            if (!compatible(row.value.trace)) return fail('checkpoint', ['readFrame', frame])
            const observed = resolve(row.value)
            if (!observed.ok) return observed
            const closed = snapshot(sampleAt(row.value, read.value, observed.value, plan.scene.seed))
            const next = step(plan, closed, row.value.trace, previous)
            if (!next.ok) return next
            const committed = history.value.commit(row.value, frame)
            if (!committed.ok) return committed
            previous = next.value
            if (frame % 24 === 0) made.push(previous)
          }
        } finally {
          history.value.dispose()
        }
      }
    }
    const next = stateful
      ? step(plan, current, trace, previous)
      : evaluate(
          current.rig,
          current.observation,
          {
            ...current.controls,
            seq: trace.seq,
            dt: previous
              ? ((trace.frame - previous.trace.frame) * plan.scene.clock.rate[1]) /
                plan.scene.clock.rate[0]
              : 0,
          },
          previous?.state,
        )
    if (!next.ok) return next
    const point = { trace, sample: current, state: next.value.state }
    return ok({
      state: point.state,
      accept() {
        if (!same) reset()
        if (seeking) {
          for (const frame of points.keys()) if (frame >= trace.frame) points.delete(frame)
        }
        for (const cp of made) points.set(cp.trace.frame, cp)
        if (stateful && trace.frame % 24 === 0) points.set(trace.frame, point)
        latest = point
      },
    })
  }
  return { prepare, reset }
}
