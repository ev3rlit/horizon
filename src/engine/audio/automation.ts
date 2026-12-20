import { exactTicks } from '../chrono/ticks.js'
import type { Seconds } from '../composition/schema.js'
import { walkData } from '../declarations.js'
import { canonical } from '../interval.js'
import { EngineFault, attempt, issue, type ErrorContext, type SourcePath } from '../result.js'
import { measureResult } from '../units/index.js'
import { checkRange, checkUnit } from '../units/range.js'
import type { AudioControl, AudioStage } from './routing.js'

export type ControlSlot = Readonly<Pick<AudioControl, 'id' | 'range'> & { source: SourcePath }>
type Setting = number | Readonly<{ slot: number; tau: Seconds }>
export type StagePlan = Readonly<
  { kind: 'gain' | 'pan'; value: Setting } | { kind: 'lowpass'; value: Setting; resonanceDb: number }
>
export function graphError(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}
export function response(tau: Seconds, path: SourcePath) {
  if (exactTicks(tau) === undefined) graphError('audio.precision', path)
  return tau
}
const units = { lowpass: 'Hz', pan: 'ratio', gain: 'normalized' } as const
function check(kind: AudioStage['kind'], value: number, path: SourcePath) {
  if (kind === 'pan' ? Math.abs(value) > 1 : kind === 'gain' ? value < 0 || value > 1 : value < 0)
    graphError('audio.range', path, { value, kind })
}

export function parameters() {
  const controls: ControlSlot[] = []
  const addresses = new Map<string, number>()
  function stage(step: AudioStage, path: SourcePath, reachable: boolean): StagePlan {
    const { kind, value } = step
    const at = [...path, 'value']
    let setting: Setting
    if (value.kind === 'control') {
      const { id, range, tau } = value
      const source = [...at, 'id']
      const r = [...at, 'range']
      checkUnit(range.unit, units[kind], [...r, 'unit'])
      checkRange(range, r)
      check(kind, range.min, [...r, 'min'])
      check(kind, range.max, [...r, 'max'])
      response(tau, [...at, 'tau'])
      let slot = addresses.get(id)
      if (slot === undefined) {
        slot = controls.length
        if (reachable) {
          controls.push({ id, range, source })
          addresses.set(id, slot)
        }
      } else if (reachable) {
        const previous = controls[slot]
        if (
          previous.range.unit !== range.unit ||
          previous.range.min !== range.min ||
          previous.range.max !== range.max
        )
          graphError('audio.control', source, { id, previous: previous.source })
      }
      setting = { slot, tau }
    } else {
      const computed = measureResult(value)
      if (!computed.ok)
        throw new EngineFault({ ...computed.error, path: [...at, ...computed.error.path] })
      checkUnit(computed.value.unit, units[kind], value.kind === 'quantity' ? [...at, 'unit'] : at)
      setting = computed.value.value
      check(kind, setting, at)
    }
    return kind === 'lowpass'
      ? { kind, value: setting, resonanceDb: step.resonanceDb }
      : { kind, value: setting }
  }
  function sample(input: Readonly<Record<string, number>>) {
    return attempt(
      () => {
        const fail = (code: string, path: SourcePath, context: ErrorContext = {}): never => {
          throw new EngineFault(
            issue(code, {
              phase: 'validation',
              kind: 'rejection',
              path: ['controls', ...path],
              context,
            }),
          )
        }
        walkData(input, { prefix: ['controls'] })
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail('audio.controls', [])
        for (const id of Object.keys(input)) if (!addresses.has(id)) fail('audio.unknown', [id])
        const values = controls.map(({ id, range }) => {
          const n = Object.getOwnPropertyDescriptor(input, id)?.value as unknown
          if (n === undefined) return fail('audio.missing', [id])
          if (typeof n !== 'number' || !Number.isFinite(n) || n < range.min || n > range.max)
            return fail('audio.range', [id], { range })
          return canonical(n)
        })
        return Object.freeze(values)
      },
      'validation',
      'audio.controls',
    )
  }
  return { controls, stage, sample }
}
