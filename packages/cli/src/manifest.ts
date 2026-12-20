import { z } from 'zod'
import {
  asIssue,
  declarationSource,
  defineWorld,
  EngineFault,
  err,
  issue,
  ok,
  type Result,
  type SourcePath,
} from './core.js'

export const manifestName = 'everlight.project.json'
// RE2's \s is ASCII-only. Spell out the other ECMAScript spaces for
// the shared schema. Use the raw string in JSON Schema because RegExp.source
// escapes the two line separators in a form that Go cannot compile.
const nonBlank = '^[^\u2028\u2029]*[^ \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
const label = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\x00-\x1f\x7f]+$/)
  .and(z.string().regex(new RegExp(nonBlank)).meta({ pattern: nonBlank }))
// Slash-separated relative paths have identical meaning on the three desktop platforms.
const reference = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\\:\x00-\x1f\x7f]+\.([jJ][sS][oO][nN]|[yY][aA]?[mM][lL])$/)
  // Each directory starts with a non-dot, a dot followed by a non-dot,
  // or two dots followed by another character. No lookahead in Go/RE2.
  .and(z.string().regex(/^(([^./]|\.[^./]|\.\.[^/])[^/]*\/)*[^/]+$/))
export const manifestSchema = z.strictObject({
  kind: z.literal('everlight.project'),
  version: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  name: label,
  entrypoints: z.strictObject({ world: reference, game: reference.optional() }),
  dependencies: z.record(label, label),
  workspaces: z.array(reference).max(256),
})
export type Manifest = z.infer<typeof manifestSchema>
const failure = (code: string, path: SourcePath, message: string, file?: string) =>
  err(
    issue('manifest.' + code, {
      phase: 'validation',
      kind: 'rejection',
      path,
      message,
      context: file ? { file } : {},
    }),
  )

export function validateManifest(value: unknown): Result<Manifest> {
  const parsed = manifestSchema.safeParse(value)
  if (parsed.success) return ok(parsed.data)
  const item = parsed.error.issues[0]
  const path = item.path.map((k) => (typeof k === 'number' ? k : String(k)))
  if (item.code === 'unrecognized_keys') path.push(item.keys[0])
  if (path[0] === 'version') return failure('version', path, '프로젝트 버전 1을 사용하세요.')
  if (path[0] === 'kind') return failure('kind', path, 'everlight.project 선언이 필요합니다.')
  if (item.code === 'invalid_format' && (path[0] === 'entrypoints' || path[0] === 'workspaces'))
    return failure('path', path, '프로젝트 안의 JSON 또는 YAML 상대 경로를 지정하세요.')
  return failure('schema', path, '프로젝트 설정의 필드와 타입을 확인하세요.')
}

export function readManifest(text: string | undefined): Result<Manifest> {
  if (text === undefined)
    return failure('missing', [], manifestName + '이 없습니다. 단일 월드 파일을 열 수 있습니다.')
  const parsed = declarationSource(text, 'json', manifestName).read()
  if (!parsed.ok)
    return failure('syntax', parsed.error.path, '프로젝트 설정은 올바른 JSON이어야 합니다.')
  return validateManifest(parsed.value)
}

// Structure is pure. Resolve the declared file dependencies only through the supplied
// capability. The world is interpreted by the engine, not by the project schema.
export function manifestFiles(manifest: Manifest) {
  const { world, game } = manifest.entrypoints
  return [
    { file: world, path: ['entrypoints', 'world'] },
    ...(game ? [{ file: game, path: ['entrypoints', 'game'] }] : []),
    ...manifest.workspaces.map((file, index) => ({ file, path: ['workspaces', index] })),
  ]
}
export async function verifyManifest(
  manifest: Manifest,
  read: (file: string) => Promise<string>,
): Promise<Result<Manifest>> {
  for (const { file, path } of manifestFiles(manifest)) {
    let text: string
    try {
      text = await read(file)
    } catch (error) {
      if (error instanceof EngineFault && error.data.kind === 'cancelled') return err(error.data)
      return failure('unavailable', path, '참조한 파일을 읽을 수 없습니다. ' + file, file)
    }
    const data = declarationSource(text, /\.json$/i.test(file) ? 'json' : 'yaml', file).read()
    if (!data.ok) return failure('declaration', path, '참조한 선언의 형식을 확인하세요. ' + file, file)
    if (path[1] === 'world')
      try {
        defineWorld(data.value)
      } catch (error) {
        return err(
          issue('manifest.world', {
            kind: 'rejection',
            phase: 'validation',
            path,
            context: { file },
            message: '월드 선언을 확인하세요. ' + file,
            cause: asIssue(error, 'validation', 'world.invalid'),
          }),
        )
      }
  }
  return ok(manifest)
}
