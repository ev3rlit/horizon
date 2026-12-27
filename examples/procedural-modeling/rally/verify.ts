import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildId, prepare, preflight, replayPreparation } from './evidence'
import { capture } from './capture'
import { schedule } from './shots'
import { measure, verifyApi } from './measurement'
import { verifyRally } from './ledger'

// No command iterates over devices, retries a failed capture or reserves a second slot.
export async function run(args: string[]) {
  const [mode, folder, arg] = args
  if (!folder || !folder.trim() || args.length > 3)
    throw Error('Expected a fresh output path or existing evidence directory')
  const root = resolve(folder)
  if (mode === '--prepare' && arg === undefined) {
    const p = await prepare(root)
    return {
      root,
      build: p.build,
      outputs: p.outputs,
      cpu: p.cpu,
      masks: p.masks,
      motion: p.motion,
      complete: p.complete,
    }
  }
  if (mode === '--functional' && (arg === 'webgl2' || arg === 'webgpu')) {
    const p = preflight(root)
    const log = await capture(join(root, arg), arg, schedule(), 3840, 2160)
    assert.equal(log.build, p.build)
    return {
      api: arg,
      adapter: log.adapter,
      frames: log.frames.length,
      optics: log.optics,
      stage: log.stage,
    }
  }
  if (mode === '--measure' && arg) {
    assert.equal(arg, buildId(), 'Wrong measurement build')
    assert.ok(preflight(root).complete, 'Incomplete preparation')
    return measure(root, arg)
  }
  if (mode === '--verify' && arg === undefined) {
    const p = await replayPreparation(root)
    const measured = readdirSync(root).some((n) => /^rally07[-.]/.test(n))
    const ledger = measured ? verifyRally(root) : { attempts: 0 }
    const apis = ['webgl2', 'webgpu'] as const
    const missing = apis.filter((api) => !existsSync(join(root, api, 'report.json')))
    const hardware = {
      missing,
      ...Object.fromEntries(
        apis.filter((api) => !missing.includes(api)).map((api) => [api, verifyApi(root, p.build, api)]),
      ),
    }
    return {
      root,
      build: p.build,
      cpu: p.cpu,
      quality: p.complete,
      hardware,
      ledger,
      complete: p.complete && !missing.length,
    }
  }
  throw Error(
    'Expected --prepare <root> | --functional <root> webgl2|webgpu | --verify <root> | --measure <root> <build>',
  )
}
if (import.meta.main) {
  const result = await run(process.argv.slice(2))
  console.log(JSON.stringify(result, null, 2))
  if ('complete' in result && !result.complete) process.exitCode = 1
}
