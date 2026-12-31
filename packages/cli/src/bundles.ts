import { z } from 'zod'
import { readFile } from './contracts.js'
import { digest } from './functions.js'
import { readSource } from './input.js'
import { parse, reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const path = z.array(z.union([z.string(), z.int().nonnegative()]))
const origin = z
  .object({
    part: text,
    revision: text,
    path,
    document: path,
    calls: z.array(path),
  })
  .catchall(z.json())
const kept = z.object({ key: text, part: text, origin }).catchall(z.json())
const removed = z.object({ key: text }).catchall(z.json())
const report = z.object({
  version: z.literal(1),
  fingerprint: hash,
  digest: hash,
  status: z.enum(['pending', 'verified', 'failed']),
  kept: z.array(kept),
  removed: z.array(removed),
})

export const bundles: Resource = {
  kind: 'bundle',
  aliases: ['bundles'],
  summary: 'Reasons a build kept or excluded a provider, read from a local report',
  operations: [
    operation({
      ...readFile,
      verb: 'describe',
      id: 'required',
      summary: 'Read a bundle report by exact provider key or declaration ID without importing any code',
      args: z.strictObject({
        file: text.regex(/\.json$/i).describe('Local JSON report emitted by the bundle planner'),
        limit: z.int().min(1).max(100).optional(),
        offset: z.int().nonnegative().optional(),
      }),
      result: report.extend({ total: z.int(), offset: z.int() }),
      async run({ env, command }, { file, limit = 10, offset = 0 }) {
        const doc = await readSource(env, { file })
        const checked = doc.interpret((raw) => parse(report, raw))
        // Preserve input property order and all fields, including the ones hidden by this view.
        const { digest: expected, ...content } = doc.value as Record<string, unknown>
        if ((await digest(JSON.stringify(content))) !== expected)
          reject(
            'bundle.mismatch',
            ['digest'],
            '보고서 내용이 지문과 일치하지 않습니다. 같은 판에서 다시 생성하세요.',
          )
        const id = command.resource.id!
        const retained = checked.kept.filter((row) => row.key === id || row.part === id)
        const excluded = checked.removed.filter((row) => row.key === id)
        const total = retained.length + excluded.length
        if (!total)
          reject('bundle.missing', ['resource', 'id'], '보고서에 해당 선언이나 제공자가 없습니다.', {
            id,
          })
        const end = offset + limit
        return {
          ...checked,
          total,
          offset,
          kept: retained.slice(offset, end),
          removed: excluded.slice(
            Math.max(0, offset - retained.length),
            Math.max(0, end - retained.length),
          ),
        }
      },
    }),
  ],
}
