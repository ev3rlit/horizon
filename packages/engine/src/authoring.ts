/**
 * Read and write JSON and YAML declarations and locate errors in the source text.
 * @module
 */
import { sourceText } from './source-text.js'
export { diagnosticLimit, diagnosticPage } from './diagnostic-page.js'
export { declarationWriter } from './writing.js'
export {
  declarationSource,
  type Diagnostic,
  type SourcePosition,
  type SourceSpan,
  sourceSpanSchema,
} from './diagnostics.js'
import { err, issue, attempt, ok, type Result } from './result.js'
import { runTask, using, type TaskOptions, type TaskSpec } from './tasks.js'

/** Compose a trusted interpreter with either text syntax. Importing the
 * player or simulation does not bring the YAML parser into the runtime. */
export function declarationReader<T>(interpret: (document: unknown) => T) {
  return Object.freeze({
    json: (text: string) => interpret(sourceText(text, 'json').read()),
    yaml: (text: string) => interpret(sourceText(text, 'yaml').read()),
  })
}

/** Only the host supplies a URL. A declaration cannot select a network target.
 * Limit the decoded body as well as Content-Length. Release every response
 * before retrying. Syntax and semantic failures are outside the retry loop. */
export async function loadDeclaration<T>(
  url: string,
  format: 'json' | 'yaml',
  interpret: (input: unknown) => T,
  spec: TaskSpec,
  options: TaskOptions = {},
): Promise<Result<T>> {
  const limit = 4 * 1024 * 1024
  const large = () => err(issue('http.tooLarge', { phase: 'effect', context: { limit } }))
  const response = await runTask<string>(
    spec,
    {
      mode: 'read',
      run: using(
        (ctx) => fetch(url, { signal: ctx.signal, redirect: 'error' }),
        async (res, ctx) => {
          if (!res.ok)
            return err(
              issue([408, 502, 503, 504].includes(res.status) ? 'http.unavailable' : 'http.status', {
                phase: 'effect',
                context: { status: res.status },
              }),
            )
          if (Number(res.headers.get('content-length')) > limit) return large()
          if (!res.body) return ok('')
          const stream = res.body.getReader(),
            decoder = new TextDecoder('utf-8', { fatal: true })
          let length = 0,
            text = '',
            finished = false
          try {
            while (true) {
              ctx.signal.throwIfAborted()
              const { done, value } = await stream.read()
              if (done) {
                finished = true
                break
              }
              length += value.byteLength
              if (length > limit) return large()
              text += decoder.decode(value, { stream: true })
            }
            return ok(text + decoder.decode())
          } finally {
            try {
              if (!finished && !ctx.signal.aborted) await stream.cancel()
            } finally {
              stream.releaseLock()
            }
          }
        },
        async (res) => {
          if (res.body && !res.body.locked && !res.bodyUsed) await res.body.cancel()
        },
      ),
    },
    options,
  )
  return response.ok
    ? attempt(
        () => declarationReader(interpret)[format](response.value),
        'validation',
        'declaration.invalid',
      )
    : response
}

export {
  readModelProject,
  readModelProjectSync,
  packModelProject,
  readProjectImports,
  projectDigest,
  setProjectValues,
  projectLimits,
  type ProjectSnapshot,
  type ProjectSource,
  type ProjectFile,
  type ProjectLimits,
  type ProjectModule,
  type ProjectRoot,
  type ProjectControl,
} from './modeling/project-source.js'
