import { spellimals } from './presets/spellimals.mjs'

// Only the local operator can install launch code. Clients select an advertised ID.
export function install(presets = [spellimals]) {
  if (!Array.isArray(presets) || presets.length > 128) throw Error('Invalid preset list')
  const installed = new Map()
  for (const preset of presets) {
    const { id, title, prepare, recover, advisor, worldView } = preset
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
      installed.has(id) ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 128 ||
      typeof prepare !== 'function' ||
      (recover !== undefined && typeof recover !== 'function') ||
      (advisor !== undefined && typeof advisor !== 'function')
    )
      throw Error('Invalid or duplicate preset')
    // Only local code can opt into frame capture. A descriptor never supplies
    // a directory, URL, executable or a renderer to the manager.
    let view
    if (worldView !== undefined) {
      const { kind, slots } = worldView ?? {}
      const valid = (s) => typeof s === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(s)
      if (
        !valid(kind) ||
        (kind === spellimals.worldView.kind && preset !== spellimals) ||
        !Array.isArray(slots) ||
        !slots.length ||
        slots.length > 32 ||
        !slots.every(valid) ||
        new Set(slots).size !== slots.length
      )
        throw Error('Invalid preset world view')
      view = Object.freeze({ kind, slots: Object.freeze([...slots]) })
    }
    installed.set(id, { id, title, prepare, recover, advisor, worldView: view })
  }
  return {
    descriptions: Array.from(installed.values(), ({ id, title }) => ({ id, title })),
    get: (id) => installed.get(id),
    advisor(options) {
      const providers = [...installed.values()].filter((p) => p.advisor)
      if (providers.length !== 1) throw Error('Expected one policy provider')
      return providers[0].advisor(options)
    },
  }
}
