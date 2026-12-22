import { fail, finite, freeze, integer } from './contracts.js'
import { AbilityTask } from './tasks.js'
import type { AbilityRuntime, HitData, Vector3 } from './runtime.js'

export interface TargetData {
  readonly targets: readonly number[]
  readonly hits?: readonly HitData[]
  readonly origin?: Vector3
  readonly destination?: Vector3
}
export function copyTargets(input: TargetData): TargetData {
  const copy = structuredClone(input)
  if (!Array.isArray(copy.targets) || new Set(copy.targets).size !== copy.targets.length)
    fail('InvalidTargetList')
  for (const id of copy.targets) integer(id, 1)
  for (const hit of copy.hits ?? [])
    if (!copy.targets.includes(hit.targetId) || !hit.point) fail('InvalidHitTarget')
  for (const vector of [
    copy.origin,
    copy.destination,
    ...(copy.hits ?? []).flatMap((h) => [h.point, h.normal]),
  ]) {
    if (vector === undefined) continue
    if (!Array.isArray(vector) || vector.length !== 3) fail('InvalidVector')
    for (const n of vector) finite(n)
  }
  return freeze(copy)
}
export interface TargetSelectionHost {
  open(selection: {
    preview(data: TargetData): void
    confirm(data: TargetData): void
    cancel(): void
  }): () => void
}
export class TargetSelectionTask extends AbilityTask<TargetData> {
  #preview?: TargetData
  get preview() {
    return this.#preview
  }
  #session?: AbilityRuntime
  #host?: TargetSelectionHost
  constructor(session: AbilityRuntime, host: TargetSelectionHost) {
    super()
    this.#session = session
    this.#host = host
  }
  protected onStart() {
    this.cleanup(() => {
      this.#session = undefined
      this.#host = undefined
      this.#preview = undefined
    })
    const accept = (data: TargetData, confirm: boolean) => {
      if (this.state !== 'Running') return
      try {
        const selection = copyTargets(data)
        if (confirm && selection.targets.some((id) => !this.#session?.resolveSystem(id)))
          fail('StaleTarget')
        this.#preview = selection
        if (confirm) this.complete(selection)
      } catch (e) {
        this.failed(e)
      }
    }
    this.cleanup(
      this.#host!.open({
        preview: (d) => accept(d, false),
        confirm: (d) => accept(d, true),
        cancel: () => this.cancel(),
      }),
    )
  }
}
