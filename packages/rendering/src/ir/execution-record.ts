import { z } from 'zod'

const name = z.string().min(1)
const pair = (item: z.ZodNumber) => z.tuple([item, item]).readonly()
const halo = pair(z.number().int().nonnegative())
const footprint = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('all') }).readonly(),
  z
    .strictObject({
      kind: z.literal('grid'),
      step: pair(z.number().int().positive()),
      shift: pair(z.number().int()),
      halo,
      edge: z.enum(['clamp', 'repeat', 'border']),
    })
    .readonly(),
  z.strictObject({ kind: z.literal('projection'), transform: name, bounds: name, halo }).readonly(),
])
export const evaluationSchema = z
  .strictObject({
    version: z.literal(1),
    domain: z.enum(['world-xz', 'world-xyz', 'light', 'probe', 'view', 'screen', 'object']),
    consumer: z.enum(['camera', 'shadow', 'probe', 'reflection', 'medium', 'shared']),
    output: name,
    samples: z.array(z.strictObject({ read: name, footprint }).readonly()).readonly(),
    depends: z.array(z.enum(['time', 'view', 'jitter', 'derivatives', 'history', 'order'])).readonly(),
  })
  .readonly()

export const operationId = z.string().regex(/^[a-zA-Z][a-zA-Z0-9._-]*@[1-9][0-9]*$/)
export const operationParams = z
  .record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.array(z.number()).readonly()]))
  .readonly()
const valueStep = z
  .strictObject({
    op: operationId,
    args: z.array(z.int().nonnegative()).readonly(),
    gives: z.enum([
      'field',
      'color',
      'slope',
      'point',
      'mapping',
      'cells',
      'tiles',
      'stripes',
      'surface',
    ]),
    params: operationParams,
  })
  .readonly()
export const surfaceGraphSchema = z
  .strictObject({
    version: z.literal(1),
    steps: z.array(valueStep).min(1).readonly(),
    result: z.int().nonnegative(),
  })
  .superRefine((g, ctx) => {
    if (g.steps[g.result]?.gives !== 'surface')
      ctx.addIssue({ code: 'custom', message: 'The graph must return a surface.', path: ['result'] })
    g.steps.forEach((step, i) =>
      step.args.forEach((a, j) => {
        if (a >= i)
          ctx.addIssue({
            code: 'custom',
            message: 'Arguments must precede their consumer.',
            path: ['steps', i, 'args', j],
          })
      }),
    )
  })
  .readonly()
export type SurfaceGraph = z.infer<typeof surfaceGraphSchema>
export type Evaluation = z.infer<typeof evaluationSchema>
