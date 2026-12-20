import type { Geometry } from '../../../../src/engine/compile'
import type { Renderer, Stage, StageEdit } from '../../../../src/engine/runtime'
import type { Frame } from '../../../../src/engine/time'
import type { World } from '../../../../src/engine/world'

export interface Output {
  readonly id: string
  visible: boolean
  prepare(world: World, geometry: Geometry): Stage
  draw(stage: Stage, frame: Frame): void
}
type SetOfStages = { world: World; geometry: Geometry; stages: Map<Output, Stage> }

// Runtime owns the clock, the compiler cache and the transaction. Each display
// owns only its device, stage and camera. Joining a view never calls load().
export class StageGroup implements Renderer {
  private outputs = new Set<Output>()
  private active?: SetOfStages
  get sections() {
    return this.active?.geometry.sections
  }
  async add(output: Output) {
    const active = this.active
    if (this.outputs.has(output)) return
    if (active) {
      const stage = output.prepare(active.world, active.geometry)
      try {
        await stage.ready
      } catch (error) {
        stage.dispose()
        throw error
      }
      active.stages.set(output, stage)
    }
    this.outputs.add(output)
  }
  remove(output: Output) {
    if (!this.outputs.delete(output)) return
    const stages = this.active?.stages
    const stage = stages?.get(output)
    stages?.delete(output)
    stage?.dispose()
  }
  pick(output: Output, x: number, y: number) {
    return this.active?.stages.get(output)?.pick?.(x, y)
  }
  prepare(world: World, geometry: Geometry): Stage {
    const stages = new Map<Output, Stage>()
    const set = { world, geometry, stages }
    const dispose = () => {
      if (this.active === set) this.active = undefined
      for (const stage of stages.values()) stage.dispose()
      stages.clear()
    }
    try {
      for (const output of this.outputs) stages.set(output, output.prepare(world, geometry))
    } catch (error) {
      dispose()
      throw error
    }
    return {
      ready: Promise.all([...stages.values()].map((s) => s.ready)).then(() => {}),
      canReuse: (next) => stages.size > 0 && [...stages.values()].every((s) => s.canReuse?.(next)),
      edit: (next, data) => {
        const edits: StageEdit[] = []
        const rollback = () => {
          for (const edit of edits.reverse()) edit.rollback()
        }
        try {
          for (const stage of stages.values()) {
            const edit = stage.edit?.(next, data)
            if (!edit) {
              rollback()
              return
            }
            edits.push(edit)
          }
        } catch (error) {
          rollback()
          throw error
        }
        return {
          commit() {
            for (const edit of edits) edit.commit()
            set.world = next
            set.geometry = data
          },
          rollback,
        }
      },
      draw: (frame) => {
        for (const [out, stage] of stages) if (out.visible) out.draw(stage, frame)
        this.active = set
      },
      dispose,
    }
  }
  // Dimensions and GPU device lifetime belong to each output independently.
  resize() {}
  dispose() {
    this.outputs.clear()
  }
}
