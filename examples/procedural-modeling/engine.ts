import { z } from 'zod'
import {
  axis,
  compileSurface,
  lattice,
  point,
  scalarField,
  space,
  surface,
} from '../../packages/engine/src/field/index.js'
import {
  combineAssembly,
  defineFeature,
  materializeModel,
  radialSites,
  type Assembly,
  type AssemblyLeaf,
} from '../../packages/engine/src/modeling/index.js'
import { EngineFault, type Result } from '../../packages/engine/src/result.js'
import { quantity } from '../../packages/engine/src/units/index.js'
import { bendRadius, engineShapes, motorHeight, supportHeight } from './engine-shapes.js'

export { engineShapes }

function read<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

const floor = space('Floor', 'm')
const elevation = scalarField(lattice(floor, axis(-2, 2, 2), axis(-2, 2, 2)), 'm', [0, 1, 0.5, 1.5])
export const ground = surface(elevation, quantity('m', 0.125))

type Position = [number, number, number]
const socket = (position: Position) => ({ position, axis: [0, 1, 0] as Position })
const foot = (x = 0) => ({ position: [x, 0, 0] as Position, axis: [0, -1, 0] as Position })
const boltIds = ['bolt0', 'bolt1', 'bolt2', 'bolt3', 'bolt4', 'bolt5', 'bolt6', 'bolt7'] as const

/** Reuse this module under any parent. All joint and clearance paths are relative. */
export const motor = defineFeature(
  z.strictObject({
    boltRadius: z.number().positive().max(1).default(0.9),
    tallBolt: z.enum(boltIds).optional(),
  }),
  ({ boltRadius, tallBolt }): Assembly => {
    const sites = radialSites(boltIds, boltRadius, motorHeight)
    const bolts = sites.map(({ id, position }): AssemblyLeaf => ({
      id,
      position: [...position],
      shape: id === tallBolt ? 'tall' : 'standard',
      color: '#bbb9b0',
      anchors: { base: foot() },
    }))
    const upper = ['pipe', ...boltIds]
    return {
      id: 'motor',
      position: [0, supportHeight, 0],
      children: [
        {
          id: 'body',
          shape: 'body',
          color: '#465972',
          anchors: {
            base: foot(),
            inlet: socket([-bendRadius, motorHeight, 0]),
            outlet: socket([bendRadius, motorHeight, 0]),
            ...Object.fromEntries(sites.map(({ id, position }) => [id, socket(position)])),
          },
        },
        {
          id: 'pipe',
          shape: 'pipe',
          color: '#b37950',
          position: [0, motorHeight, 0],
          anchors: { inlet: foot(-bendRadius), outlet: foot(bendRadius) },
        },
        ...bolts,
      ],
      attachments: [
        ...['inlet', 'outlet'].map((anchor) => ({
          from: { part: ['body'], anchor },
          to: { part: ['pipe'], anchor },
        })),
        ...sites.map(({ id }) => ({
          from: { part: ['body'], anchor: id },
          to: { part: [id], anchor: 'base' },
        })),
      ],
      clearances: upper.flatMap((id, i) =>
        upper.slice(i + 1).map((other) => ({
          kind: 'parallelCylinders' as const,
          left: [id],
          right: [other],
          minimum: 0.1,
        })),
      ),
    }
  },
)

/** B02. Place the entire engine on the sampled tangent plane. */
export function engineSource(options: Parameters<typeof motor>[0] = {}, x = 0.8, z = -0.4): Assembly {
  const site = read(compileSurface(ground).read(point(floor, x, z)))
  return {
    id: 'engine',
    position: [...site.position],
    up: [...site.normal],
    children: [
      {
        id: 'support',
        shape: 'support',
        color: '#343944',
        anchors: { top: socket([0, supportHeight, 0]) },
      },
      motor(options),
    ],
    attachments: [
      {
        from: { part: ['support'], anchor: 'top' },
        to: { part: ['motor', 'body'], anchor: 'base' },
      },
    ],
  }
}

if (import.meta.main) {
  const shapes = engineShapes()
  const before = read(combineAssembly(engineSource(), shapes))
  const after = read(combineAssembly(engineSource({ tallBolt: 'bolt3' }), shapes))
  const display = read(materializeModel(after.parts, 2))
  const bolts = before.parts
    .filter(({ shape }) => shape === 'standard')
    .map(({ id, solid, shape }) => {
      const edited = after.parts.find((part) => part.id === id)!
      return { id, before: shape, after: edited.shape, reused: solid === edited.solid }
    })
  console.log(
    JSON.stringify(
      {
        parts: after.parts.length,
        meshes: display.meshes.length,
        mounts: after.attachments.length,
        checks: after.clearances.length,
        minimumEnvelopeGapMetres: Math.min(...after.clearances.map((check) => check.gap)),
        bolts,
      },
      null,
      2,
    ),
  )
}
