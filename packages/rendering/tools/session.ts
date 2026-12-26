import { existsSync, readFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'
import { declarationReader, EngineFault } from '../src/engine'
import type { RenderScene } from '../src/host'
import { parseDocument, parseSource, renderPortSchema, type RenderingLibrary } from '../src/index'
import { fail } from '../src/ir/fault'
import { idSchema } from '../src/ir/schema'
import { withGpuPage, type Page } from './gpu-page'
import {
  startSession,
  type Answer,
  type AuthoredScene,
  type Question,
  type SessionOptions,
} from './session.page'

export type { Question, SessionOptions } from './session.page'

/** A scene that is drawn and waits for questions. */
export type Session = Readonly<{
  ask(question: Question): Promise<unknown>
  close(): Promise<void>
}>

/** Shows a bare document, for questions that need no world. */
const emptyScene = {
  world: {
    id: 'empty',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
} satisfies Omit<RenderScene, 'document'>

const unwrap = (given: Answer): unknown => {
  if (given.ok) return given.value
  throw new EngineFault(given.error)
}
type PageScope = { session: (question: Question) => Promise<Answer> }
type PageStart = { start: (options: SessionOptions) => Promise<Answer> }

const portRegistry = z
  .strictObject({
    inputs: z.record(idSchema, renderPortSchema),
    outputs: z.record(idSchema, renderPortSchema),
    required: z.array(idSchema).optional(),
  })
  .optional()

/** Data files cannot choose the code that expands them. Only the host may provide a library. */
async function offlineScene(path: string, library?: string): Promise<RenderScene | AuthoredScene> {
  const format = extname(path).toLowerCase()
  if (!['.json', '.yaml', '.yml'].includes(format)) {
    if (library)
      fail('library', ['scene'], 'A library requires a JSON or YAML rendering source.', {}, 'validation')
    const { default: scene } = (await import(pathToFileURL(path).href)) as { default?: RenderScene }
    if (!scene?.document) noScene(path)
    return scene
  }
  // Read again on every request, including in a long-lived MCP process.
  const reader = declarationReader((data) => data)
  const data = reader[format === '.json' ? 'json' : 'yaml'](readFileSync(path, 'utf8'))
  if ((data as { kind?: string } | null)?.kind !== 'rendering.source') {
    if (library)
      fail('library', ['library'], 'Only rendering.source data can use a library.', {}, 'validation')
    return { ...emptyScene, document: parseDocument(data) }
  }
  const source = parseSource(data)
  if (!library || !existsSync(resolve(library)))
    fail(
      'library',
      ['library'],
      'Supply a trusted library module for this rendering source.',
      {},
      'validation',
    )
  const module = (await import(pathToFileURL(resolve(library)).href)) as {
    default?: RenderingLibrary
    ports?: unknown
    modules?: RenderScene['modules']
  }
  if (typeof module.default?.expand !== 'function')
    fail('library', ['library'], 'The library must export a default RenderingLibrary.', {}, 'validation')
  const ports = portRegistry.safeParse(module.ports)
  if (!ports.success) {
    const first = ports.error.issues[0]
    fail(
      'library',
      ['library', 'ports', ...first.path.map((p) => (typeof p === 'number' ? p : String(p)))],
      first.message,
      {},
      'validation',
    )
  }
  const { modules } = module
  if (
    modules !== undefined &&
    (!Array.isArray(modules) || modules.some((m) => typeof m?.id !== 'string'))
  )
    fail('library', ['library', 'modules'], 'Expected a list of host modules.', {}, 'validation')
  return { ...emptyScene, source, library: module.default, ports: ports.data, modules }
}

/** Opens a scene module or expanded JSON. Offline sessions also accept a source and a trusted library. */
export async function openSession(
  file: string,
  options: SessionOptions & { library?: string },
): Promise<Session> {
  const path = resolve(file)
  if (!existsSync(path)) fail('sceneFile', ['scene'], `There is no file ${file}`, { file }, 'validation')
  const json = extname(path) === '.json'
  if (options.backend === 'offline') {
    const ask = await startSession(await offlineScene(path, options.library), options)
    // The same trip through JSON that an answer from a page takes.
    return {
      ask: async (question) => JSON.parse(JSON.stringify(await ask(question))) as unknown,
      close: async () => {},
    }
  }

  if (options.library || /\.ya?ml$/i.test(path))
    fail('toolInput', ['backend'], 'Rendering sources are supported offline only.', {}, 'validation')
  const contents = `
    import { answer, startSession } from './session.page'
    // Loaded late, so that a mistake in the declarations of the scene is an answer too.
    const load = async () => {
      const loaded = await import(${JSON.stringify(path)})
      return ${json ? `{ ...${JSON.stringify(emptyScene)}, document: loaded.default }` : 'loaded.default'}
    }
    globalThis.start = (options) => answer(async () => {
      const scene = await load()
      if (!scene?.document) return false
      const ask = await startSession(scene, options)
      globalThis.session = (question) => answer(() => ask(question))
      return true
    })
  `
  let finish = () => {}
  let page: Page
  let closed!: Promise<void>
  const running = new Promise<void>((opened, failed) => {
    closed = withGpuPage(
      { contents, resolveDir: dirname(fileURLToPath(import.meta.url)) },
      (opening) => {
        page = opening
        opened()
        return new Promise<void>((done) => (finish = done))
      },
      // Timestamps in steps of 65 us would hide most passes.
      { gpu: 'profile' },
    )
    closed.catch(failed)
  })
  await running
  const session: Session = {
    ask: async (question) =>
      unwrap(
        await page.evaluate(
          (asked) => (globalThis as unknown as PageScope).session(asked),
          question as Question,
        ),
      ),
    async close() {
      finish()
      await closed
    },
  }
  try {
    const drawn = unwrap(
      await page!.evaluate(
        (wanted) => (globalThis as unknown as PageStart).start(wanted),
        options as SessionOptions,
      ),
    )
    if (!drawn) noScene(file)
    return session
  } catch (error) {
    await session.close().catch(() => {})
    throw error
  }
}
function noScene(file: string): never {
  return fail(
    'sceneFile',
    ['scene'],
    `${file} has no default export with a document, a world and a camera`,
    { file },
    'validation',
  )
}
