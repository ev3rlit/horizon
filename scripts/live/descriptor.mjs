import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

export const transports = ['http', 'ws', 'unix', 'stdio']
export const limit = 8 * 1024 * 1024
export const timeout = 10_000

export function unavailable(code = 'live.transportUnavailable') {
  return Object.assign(new Error(code), { code })
}

function check(value) {
  if (!value) throw unavailable('live.invalidDescriptor')
}

export function validate(config) {
  check(config?.kind === 'everlight.live' && config.version === 1)
  check(typeof config.session === 'string' && config.session.length > 0)
  check(typeof config.token === 'string' && /^[\w.-]{1,256}$/.test(config.token))
  check(Object.keys(config).length === 6)
  check(config.endpoints && !Array.isArray(config.endpoints))
  check(
    transports.includes(config.defaultTransport) &&
      Object.hasOwn(config.endpoints, config.defaultTransport),
  )
  for (const [kind, value] of Object.entries(config.endpoints)) {
    check(transports.includes(kind))
    if (kind === 'unix') check(value === 'rpc.sock')
    else if (kind === 'stdio') check(value === true)
    else check(Number.isInteger(value) && value > 0 && value <= 65535)
  }
  return config
}

function owned(stat) {
  return process.getuid === undefined || stat.uid === process.getuid()
}

/** Accept local host descriptors only, never URLs or commands supplied by a project. */
export async function readLive(file, project = process.cwd()) {
  check(
    typeof file === 'string' &&
      /^(?:\.\/)?\.everlight-live-[a-zA-Z0-9]+\/[a-zA-Z0-9_-]+\.json$/.test(file),
  )
  const path = join(await realpath(project), file)
  const parent = await lstat(dirname(path))
  check(parent.isDirectory() && owned(parent) && !(parent.mode & 0o077))
  const f = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await f.stat()
    check(info.isFile() && info.size <= 4096 && info.nlink === 1 && owned(info) && !(info.mode & 0o077))
    let config
    try {
      config = JSON.parse(await f.readFile('utf8'))
    } catch {
      throw unavailable('live.invalidDescriptor')
    }
    return validate(config)
  } finally {
    await f.close()
  }
}

export async function socketPath(file, project = process.cwd()) {
  if (process.platform === 'win32') throw unavailable('live.transportUnsupported')
  const path = join(await realpath(project), dirname(file), 'rpc.sock')
  const stat = await lstat(path)
  check(stat.isSocket() && owned(stat) && (await realpath(dirname(path))) === dirname(path))
  // Unix-domain addresses have OS-specific limits. Node can silently truncate long names.
  const name = relative(process.cwd(), path)
  if (Buffer.byteLength(name) > 103) throw unavailable('live.transportUnsupported')
  return name
}
