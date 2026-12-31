import type { Brush, SurfaceContact } from '../../../packages/terrain-deformation/src/index'
import { ref } from '../../../packages/engine/src/composition/dsl'
import { compileGame } from '../../../packages/engine/src/composition/game-compiler'
import { openCatalogs, type Catalogs } from '../../../packages/engine/src/game-data'
import { brushes, contactLab, strokes } from '../../../works/contacts'
import catalog from '../../../works/data/catalog.json' with { type: 'json' }

type Point = { x: number; z: number }
type Position = Point & Pick<SurfaceContact, 'foot' | 'from' | 'yaw'>

/** Pointer or keyboard supplies coordinates. The rules resolve contact duration
 * and load, and the material solver receives a single immutable command. */
export function instruments(data: Catalogs = openCatalogs(catalog, 1)) {
  const run = compileGame(contactLab(data)).create()
  function instrument(brush: Brush) {
    const read = (key: string) => run.reader(ref(brush, key))
    const width = read('width')(),
      length = read('length')(),
      time = read('contactTime')
    const stride = read('stride')(),
      offset = read('offset')()
    const examples = strokes(data, brush).map(({ x, z, yaw, right, fromX, fromZ }) => {
      const from = fromX === null || fromZ === null ? undefined : { x: fromX, z: fromZ }
      return {
        x,
        z,
        foot: right ? ('right' as const) : ('left' as const),
        from,
        yaw: from ? Math.atan2(x - from.x, z - from.z) : yaw,
      }
    })
    return {
      examples,
      stride,
      offset,
      dwell: read('dwell')(),
      contact(position: Position, hold?: number): SurfaceContact {
        const { from, x, z } = position
        if (hold !== undefined && (!Number.isFinite(hold) || hold < 0))
          throw new RangeError('접촉 시간은 0 이상이어야 합니다.')
        const event = hold !== undefined ? 'hold' : from ? 'drag' : 'tap'
        const value = hold ?? (from ? Math.hypot(x - from.x, z - from.z) : 1)
        const [effect] = run.send(event, value, brush)
        if (effect?.name !== 'imprint') throw Error('접촉 효과가 없습니다.')
        return Object.freeze({
          ...position,
          from: from && Object.freeze({ ...from }),
          brush,
          width,
          length,
          duration: time(),
          normalForce: effect.value,
        })
      },
    }
  }
  const tools = new Map(brushes.map((id) => [id, instrument(id)]))
  return {
    tool: (brush: Brush) => tools.get(brush)!,
    force: (value: number) => {
      run.send('force', value)
    },
  }
}
