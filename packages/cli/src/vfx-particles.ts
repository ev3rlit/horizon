import { z } from 'zod'
import type { SourcePath } from './core.js'
import {
  after,
  appearance,
  compileVfxResult,
  decal,
  delay,
  layerSchema,
  paintSchema,
  particles,
  spray,
  spraySchema,
  stationary,
  vfx,
  type Layer,
} from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { overlaidSource } from './locations.js'
import { elapsed } from './program.js'
import { inputFile, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

// An option-created value has no source bytes, even inside an existing array.
type Origin = [SourcePath, SourceDocument?]
// The public compiler checks the physics of a complete layer. Supply the
// other half for standalone motion or paint, leaving inter-layer references
// until effect assembly. Project diagnostics to the original fragments.
function check(layer: Layer, ...origins: Origin[]) {
  const local = { ...layer, after: [] }
  const base = (path: SourcePath) => ['parts', 0, ...path]
  located(
    (error) => {
      for (const [path, doc] of origins) {
        const prefix = base(path)
        if (prefix.every((key, i) => error.path[i] === key))
          return doc ? overlaidSource(doc.diagnose, prefix, doc.diagnose)(error) : []
      }
      return []
    },
    () => unwrap(compileVfxResult(vfx('Layer', local))),
  )
  return layer
}

const motion = layerSchema.shape.motion
const { count, speed, spread, acceleration } = spraySchema.shape
const { shape, color, radius, opacity } = paintSchema.shape
const sprayFields = ['count', 'speed', 'spread', 'acceleration']
export const particleParts: Resource[] = [
  {
    kind: 'vfx-motion',
    summary: 'Motion shared by all particles in one layer',
    schemas: { 'vfx-motion': motion },
    operations: [
      operation({
        verb: 'create',
        effect: 'read',
        permissions: ['read'],
        argumentPermissions: {
          speed: ['filesystem'],
          spread: ['filesystem'],
          acceleration: ['filesystem'],
        },
        positional: ['mode'],
        summary:
          'Choose a stationary particle or specify the speed, cone half-angle and vertical acceleration',
        args: z.strictObject({
          mode: z.enum(['stationary', 'spray']),
          count: count.optional(),
          passThrough,
          speed: inputFile('Speed measure or range in m/s (- for stdin)').optional(),
          spread: inputFile('Cone half-angle in deg or rad (- for stdin)').optional(),
          acceleration: inputFile('Vertical acceleration in m/s2 (- for stdin)').optional(),
        }),
        conditions: [
          {
            when: 'mode',
            is: 'spray',
            then: { require: sprayFields },
            otherwise: { exclude: sprayFields },
          },
        ],
        result: motion,
        async run({ env }, args) {
          if (args.mode === 'stationary') return stationary()
          const files = comparisonInputs(env)
          const velocity = await readOperand(files, args.speed!, 'speed')
          const angle = await readOperand(files, args.spread!, 'spread')
          const pull = await readOperand(files, args.acceleration!, 'acceleration')
          const motion = spray(
            args.count!,
            velocity.interpret(speed.parse),
            angle.interpret(spread.parse),
            pull.interpret(acceleration.parse),
          )
          return check(
            particles('Part', motion, decal().appearance),
            [['motion', 'speed'], velocity],
            [['motion', 'spread'], angle],
            [['motion', 'acceleration'], pull],
          ).motion
        },
      }),
    ],
  },
  {
    kind: 'vfx-appearance',
    summary: 'A particle shape, color and two single-play animation tracks',
    schemas: { 'vfx-appearance': paintSchema },
    operations: [
      operation({
        ...readFile,
        verb: 'create',
        summary: 'Combine radius in metres and normalized opacity with a shape and RGB color',
        args: z.strictObject({
          shape,
          color,
          passThrough,
          radius: inputFile('Radius track in m (- for stdin)'),
          opacity: inputFile('Opacity track in normalized units (- for stdin)'),
        }),
        result: paintSchema,
        async run({ env }, args) {
          const files = comparisonInputs(env)
          const width = await readOperand(files, args.radius, 'radius')
          const alpha = await readOperand(files, args.opacity, 'opacity')
          const paint = appearance(
            args.shape,
            args.color,
            width.interpret(radius.parse),
            alpha.interpret(opacity.parse),
          )
          return check(
            particles('Part', stationary(), paint),
            [['appearance', 'radius'], width],
            [['appearance', 'opacity'], alpha],
          ).appearance
        },
      }),
    ],
  },
]

export async function customLayer(env: Environment, name: string, movement: string, look: string) {
  const files = comparisonInputs(env)
  const moving = await readOperand(files, movement, 'motion')
  const paint = await readOperand(files, look, 'appearance')
  const layer = particles(name, moving.interpret(motion.parse), paint.interpret(paintSchema.parse))
  return check(layer, [['motion'], moving], [['appearance'], paint])
}

export const timeLayer = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Append a prerequisite or delay and resolve layer IDs when the effect is assembled',
  args: z.strictObject({
    ...source,
    passThrough,
    after: layerSchema.shape.id.optional(),
    delay: text.describe('Additional delay in seconds or a duration').optional(),
  }),
  conditions: [{ when: 'after', otherwise: { require: ['delay'] } }],
  result: layerSchema,
  async run({ env }, args) {
    const wait =
      args.delay === undefined ? undefined : elapsed(args.delay, undefined, ['arguments', 'delay'])
    const doc = await readSource(env, args)
    let layer = doc.interpret(layerSchema.parse)
    if (args.after) layer = after(args.after, layer)
    const origins: Origin[] = [[[], doc]]
    if (wait !== undefined) {
      origins.unshift([['delays', layer.delays.length]])
      layer = delay(wait, layer)
    }
    return check(layerSchema.parse(layer), ...origins)
  },
})
