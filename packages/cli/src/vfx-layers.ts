import { z } from 'zod'
import {
  layerSchema,
  paintSchema,
  vfxSchema,
  sparks,
  dust,
  lightFlash,
  shockwave,
  decal,
  spraySchema,
} from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import { activeMember } from './declaration-edits.js'
import { source } from './input.js'
import { inputFile, reject } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'
import { customLayer, timeLayer } from './vfx-particles.js'
import { prepareEffect } from './vfx-plan.js'

const subject = z.strictObject({ ...source, passThrough })
const motion = layerSchema.shape.motion
const { radius, opacity } = paintSchema.shape
export async function layerNames({ env, file }: IdentifierQuery) {
  if (!file || file === '-') return []
  return (await prepareEffect(env, { file })).plan.layers.map((layer) => layer.id)
}
export const vfxLayers: Resource = {
  kind: 'vfx-layer',
  aliases: ['vfx-layers'],
  summary: 'Effective particle layers with motion, color and reusable animation tracks',
  identifier: vfxSchema.shape.id,
  identifiers: layerNames,
  schemas: { 'vfx-layer': layerSchema },
  operations: [
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { motion: ['filesystem'], appearance: ['filesystem'] },
      summary: 'Name a preset or combine motion and appearance into a reusable layer',
      args: z.strictObject({
        preset: z.enum(['sparks', 'dust', 'flash', 'shockwave', 'decal']).optional(),
        motion: inputFile('Particle motion (- for stdin)').optional(),
        appearance: inputFile('Shape, color and tracks (- for stdin)').optional(),
        count: spraySchema.shape.count.optional(),
        passThrough,
      }),
      conditions: [
        {
          when: 'preset',
          then: { exclude: ['motion', 'appearance'] },
          otherwise: { require: ['motion', 'appearance'] },
        },
        { when: 'count', then: { require: ['preset'], choices: { preset: ['sparks', 'dust'] } } },
      ],
      result: layerSchema,
      run({ command, env }, { preset, count, motion, appearance }) {
        const name = command.resource.id!
        switch (preset) {
          case 'sparks':
            return sparks(name, count)
          case 'dust':
            return dust(name, count)
          case 'flash':
            return lightFlash(name)
          case 'shockwave':
            return shockwave(name)
          case 'decal':
            return decal(name)
          default:
            return customLayer(env, name, motion!, appearance!)
        }
      },
    }),
    timeLayer,
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List active definitions in particle buffer order',
      args: subject,
      result: z.array(layerSchema),
      async run({ env }, args) {
        const { plan } = await prepareEffect(env, args)
        return plan.layers.map(({ source }) => activeMember(layerSchema, plan.ir, source))
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract one active layer, its motion, appearance, radius or opacity track',
      args: subject.extend({
        emit: z.enum(['layer', 'motion', 'appearance', 'radius', 'opacity']).optional(),
      }),
      result: z.union([layerSchema, motion, paintSchema, radius, opacity]),
      async run({ env, command }, args) {
        const { plan } = await prepareEffect(env, args)
        const id = command.resource.id!
        const entry = plan.layers.find((layer) => layer.id === id)
        if (!entry)
          reject('vfx.layer.missing', ['resource', 'id'], '활성 레이어에 이 ID가 없습니다.', { id })
        const layer = activeMember(layerSchema, plan.ir, entry.source)
        switch (args.emit) {
          case 'motion':
          case 'appearance':
            return layer[args.emit]
          case 'radius':
          case 'opacity':
            return layer.appearance[args.emit]
          default:
            return layer
        }
      },
    }),
  ],
}
