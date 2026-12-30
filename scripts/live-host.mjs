import { randomBytes, randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { openSession, createLiveGame, createLiveWorlds } from 'everlight-engine/live'
import { bindLive } from './live/index.mjs'
import { exportSlots } from './live/export.mjs'
import { liveModels } from '../packages/editor/src/live/models.ts'

const token = () => randomBytes(32).toString('hex')
const editor = ['read', 'edit', 'play', 'configure', 'input', 'state']
const profiles = ['headless', 'canvas', 'editor-game']

const editorProjects = {
  talus: async () =>
    (await import('../examples/procedural-modeling/pickup/authoring.ts')).talusProject('finish', 2080),
  ember: async () =>
    (await import('../examples/procedural-modeling/motorcycle/design.ts')).motorcycleProject('finish'),
  castella: async () =>
    (await import('../examples/procedural-modeling/castella/design.ts')).castellaProject(),
}

/** Opt-in development host. The application can register its own executing owners. */
export async function startLiveHost({
  profile = 'headless',
  model = 'talus',
  assembled = false,
  project,
  observeFrame,
  listen = ['http'],
  origin = process.env.LIVE_ORIGIN ?? 'http://127.0.0.1:5743',
  owners,
  slots = exportSlots(),
  stdin,
  stdout,
  legacy = false,
} = {}) {
  if (
    !profiles.includes(profile) ||
    !liveModels.includes(model) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)
  )
    throw Error('live.profile')
  const sessionId = randomUUID(),
    secret = token()
  let binding, bridge
  const session = openSession({
    session: sessionId,
    exportSource: slots.write,
    ticket(requested) {
      if (!binding.config.endpoints.ws || requested !== origin || profile === 'headless')
        throw Error('live.origin')
      const browser = token()
      session.grant(browser, {
        writer: 'view-' + randomUUID(),
        ...(profile === 'canvas'
          ? { permissions: ['read', 'input'], operations: ['display'] }
          : { permissions: editor }),
      })
      return { ticket: binding.issueTicket(browser, origin), port: binding.config.endpoints.ws }
    },
  })
  try {
    session.grant(secret, {
      writer: 'rule',
      permissions: [...editor, 'write', 'checkpoint', 'ticket'],
      slots: slots.names,
    })
    if (owners) owners.forEach(session.register)
    else {
      if (profile !== 'canvas') {
        const worlds = createLiveWorlds()
        const target = session.register(worlds)
        if (legacy) {
          const { bindLegacyWorlds } = await import('./live/legacy.mjs')
          bridge = await bindLegacyWorlds(worlds, () => session.changed(target))
        }
        for (const id of ['arena', 'training']) session.register(createLiveGame(id, { seed: 71 }))
      }
      if (profile !== 'headless') {
        const { createLiveModel, createLiveUI } =
          await import('../packages/editor/src/live/documents.ts')
        const open =
          project ?? (profile === 'canvas' && !assembled ? undefined : await editorProjects[model]())
        session.register(createLiveModel({ id: model, open }))
        if (profile === 'editor-game') session.register(createLiveUI())
      }
    }
    binding = await bindLive({
      session: sessionId,
      token: secret,
      listen,
      stdin,
      stdout,
      origins: [origin],
      dispatch: session.dispatch,
      observeFrame,
      authorize: session.authorize,
      onDisconnect: session.revoke,
    })
    return {
      session,
      inspect: () => ({ ...session.inspect(), ...binding.inspect() }),
      legacyFile: bridge?.file,
      file: binding.file,
      config: binding.config,
      async issue(rights) {
        const key = token()
        session.grant(key, rights)
        return {
          file: await binding.descriptor(key),
          revoke() {
            session.revoke(key)
            binding.revoke(key)
          },
        }
      },
      async close() {
        try {
          await bridge?.close()
        } finally {
          try {
            session.close()
          } finally {
            await binding.close()
          }
        }
      },
    }
  } catch (error) {
    await bridge?.close()
    session.close()
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      legacy: { type: 'boolean' },
      profile: { type: 'string' },
      listen: { type: 'string', default: 'http' },
    },
  })
  const listen = values.listen.split(',')
  const host = await startLiveHost({ profile: values.profile, listen, legacy: values.legacy })
  if (host.legacyFile) process.stderr.write('LIVE_WORLD=' + host.legacyFile + '\n')
  const shutdown = async () => {
    await host.close()
    process.disconnect?.()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  if (process.send) {
    process.once('disconnect', () => void host.close())
    process.send({ file: host.file })
  } else (listen.includes('stdio') ? process.stderr : process.stdout).write(host.file + '\n')
  if (listen.length === 1 && listen[0] === 'stdio' && !process.send) process.stdin.once('end', shutdown)
}
