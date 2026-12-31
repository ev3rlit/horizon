import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { fail } from '../../ir/fault'
import type { FilmCenter } from '../film'

type View = Float32Array | Float64Array | Uint32Array
export type Instance = object
type Counters = readonly [rays: number, shadow: number, paths: number]
export type Binary = {
  prepare(meshes: View[][], objects: Float64Array): Instance
  inspect(handle: Instance): [number, number, number, number, number]
  close(handle: Instance): void
  trace(handle: Instance, plan: Float64Array, tiles: Uint32Array, arrays: View[]): Counters
  centers(
    handle: Instance,
    plan: Float64Array,
    options: Uint32Array,
    depth: FilmCenter['depth'],
    normals: FilmCenter['normal'],
    ids: FilmCenter['instance'],
  ): void
  read(
    handle: Instance,
    plan: Float64Array,
    pixels: Uint32Array,
    options: Uint32Array,
    out: Float64Array,
  ): Counters
}
export type Compiler = { executable?: string; nodeHeaders?: string }
const load = createRequire(import.meta.url)
const root = dirname(fileURLToPath(import.meta.url))
const checksum = (x: string | Buffer) => createHash('sha256').update(x).digest('hex')

/** Opt-in Node compilation. No network requests, shell evaluation or persistent code cache. */
export function compile(code: string, compiler: Compiler) {
  if (!['darwin', 'linux'].includes(process.platform))
    fail('device.unsupported', ['native', 'platform'], 'Native compilation requires a Unix host')
  const executable = compiler.executable ?? 'clang++'
  const headers = compiler.nodeHeaders ?? resolve(dirname(process.execPath), '../include/node')
  if (!existsSync(join(headers, 'node_api.h')))
    fail('device.unsupported', ['native', 'nodeHeaders'], 'Provide Node-API headers')
  const flags = [
    '-std=c++20',
    '-O3',
    '-ffp-contract=off',
    '-fvisibility=hidden',
    '-pthread',
    '-DNAPI_VERSION=8',
    '-fPIC',
    ...(process.platform === 'darwin' ? ['-bundle', '-undefined', 'dynamic_lookup'] : ['-shared']),
  ]
  const version = execFileSync(executable, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim()
  const sources = ['math.hpp', 'bvh.hpp', 'material.hpp', 'transport.hpp', 'binding.cpp']
  const fingerprint = checksum(
    JSON.stringify([
      version,
      flags,
      process.platform,
      process.arch,
      process.version,
      sources.map((name) => checksum(readFileSync(join(root, name)))),
      checksum(code),
    ]),
  )
  const directory = mkdtempSync(join(tmpdir(), 'everlight-cpu-'))
  try {
    writeFileSync(join(directory, 'generated.hpp'), code)
    const file = join(directory, 'surface.node')
    execFileSync(
      executable,
      [...flags, '-I', headers, '-I', directory, '-I', root, join(root, 'binding.cpp'), '-o', file],
      { stdio: 'pipe', timeout: 90000 },
    )
    const binary = load(file) as Binary
    delete load.cache[file]
    return { binary, version, fingerprint }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
