// The only legacy descriptor accepted by TALUS. This importer is an explicit host
// action. The portable project loader never tries to locate a missing library.
import { z } from 'zod'
import { declarationSource } from '../../../packages/engine/src/diagnostics'
import { attempt, EngineFault, issue } from '../../../packages/engine/src/result'
import {
  projectDigest,
  setProjectValues,
  type ProjectSource,
} from '../../../packages/engine/src/modeling/project-source'
import { keys, parameters, read } from './parameters'

const legacy = z.strictObject({
  kind: z.literal('modeling.source'),
  version: z.literal(1),
  id: z.literal('talus'),
  library: z.literal('talus@1'),
  unit: z.literal('m'),
  angle: z.literal('rad'),
  seed: z.literal(42),
  program: z.strictObject({
    version: z.literal(1),
    compose: z.tuple([
      z.strictObject({
        use: z.literal('talus.pickup@1'),
        options: parameters.safeExtend({ id: z.literal('deck') }),
      }),
    ]),
  }),
  outputs: z.tuple([z.literal('deck')]),
})

export function readLegacyValues(data: unknown) {
  const source =
    typeof data === 'string' ? read(declarationSource(data, 'json', 'legacy.json').read()) : data
  const { id: _, ...values } = legacy.parse(source).program.compose[0].options
  return Object.freeze(values)
}

/** The trusted host supplies its bundled reference template, never the open user's modified file. */
export function importLegacyPickup(data: unknown, template: ProjectSource, version: '6493ad43') {
  return attempt(
    () => {
      if (
        version !== '6493ad43' ||
        template.root.id !== 'talus' ||
        template.root.seed !== 42 ||
        Object.keys(template.root.inputs).length !== keys.length ||
        keys.some((k) => !Object.hasOwn(template.root.inputs, k))
      )
        throw new EngineFault(
          issue('model.project.version', { kind: 'rejection', phase: 'validation', path: ['template'] }),
        )
      const values = readLegacyValues(data)
      const source = read(setProjectValues(template, values))
      const report = {
        template: version,
        templateDigest: template.digest,
        inputDigest: projectDigest(typeof data === 'string' ? data : JSON.stringify(data)),
        outputDigest: source.digest,
        mapped: keys.map((key) => ({ key, before: template.root.values[key], after: values[key] })),
        unmatched: [] as string[],
      }
      return { source, report }
    },
    'validation',
    'model.project.migration',
  )
}
