import { z } from 'zod'
import { checkTree } from '../declarations.js'
import type { Query } from '../game-data/schema.js'

type Feature = { readonly declaration: z.ZodType }
type Member<T> = T extends readonly (infer U)[] ? U : T

/** The host provides trusted expansions. A document only supplies their
 * registered names and data. Each option schema parses and expands once. */
export function library<const Features extends Record<string, Feature>>(features: Features) {
  type Output = Member<z.output<Features[keyof Features]['declaration']>>
  const entries = Object.entries(features)
  if (!entries.length) throw new Error('기능을 하나 이상 등록하세요.')
  const [first, ...rest] = entries.map(([name, feature]) =>
    z.strictObject({
      use: z.literal(name),
      options: feature.declaration,
    }),
  )
  const schema = z.strictObject({
    version: z.literal(1),
    compose: z
      .array(z.discriminatedUnion('use', [first, ...rest]))
      .min(1)
      .max(1024),
  })
  return {
    catalog: () => schema.toJSONSchema({ io: 'input' }),
    /** Keep feature names and their authoring types together until expansion. */
    use<K extends keyof Features & string>(use: K, options: z.input<Features[K]['declaration']>) {
      return { use, options }
    },
    from<K extends keyof Features & string>(use: K, from: Query) {
      return { use, from }
    },
    expand(document: unknown): readonly Output[] {
      checkTree(document)
      const calls = schema.parse(document).compose
      const declarations = calls.flatMap((call) => call.options) as Output[]
      checkTree(declarations)
      return Object.freeze(declarations)
    },
  }
}
