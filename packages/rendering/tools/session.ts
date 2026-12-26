import { existsSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EngineFault } from '../src/engine'
import type { RenderScene } from '../src/host'
import { fail } from '../src/ir/fault'
import { withGpuPage, type Page } from './gpu-page'
import { startSession, type Answer, type Question, type SessionOptions } from './session.page'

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

/** Opens a scene file on a backend and draws it. The file is a module whose default export is a
 * `RenderScene`, or a JSON document, which is drawn without a world. */
export async function openSession(file: string, options: SessionOptions): Promise<Session> {
  const path = resolve(file)
  if (!existsSync(path)) fail('sceneFile', ['scene'], `There is no file ${file}`, { file }, 'validation')
  const json = extname(path) === '.json'
  if (options.backend === 'offline') {
    const loaded = (await import(pathToFileURL(path).href, json ? { with: { type: 'json' } } : {})) as {
      default?: unknown
    }
    const scene = (json ? { ...emptyScene, document: loaded.default } : loaded.default) as
      RenderScene | undefined
    if (!scene?.document) noScene(file)
    const ask = await startSession(scene, options)
    // The same trip through JSON that an answer from a page takes.
    return {
      ask: async (question) => JSON.parse(JSON.stringify(await ask(question))) as unknown,
      close: async () => {},
    }
  }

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
