import { execFileSync } from 'node:child_process'
import { relative, resolve } from 'node:path'
import type { Plugin } from 'esbuild'
import { digest } from './freeze'
import { driver } from './profile'
import type { Height, Mode } from './route'

/** The renderer in this revision produced the original reference images. Select the
 * product sources before bundling. A comparison never checks out files in the shared tree. */
const revisions: Record<string, string> = {
  projected: 'eb145fed48d50811c02b3a2059417f444ad23549',
  baseline: '03eab09ca264c61b7268d9ce54d35b2768cef539',
  prefix: 'c9627957a2cbf014ea94342b7304660eedf7243a',
  covered: '049ba99e818c50770904c3bb3dcf9c808da75114',
  coveredSky: '049ba99e818c50770904c3bb3dcf9c808da75114',
  surface: '9281e97a8b1bfec3a1aefd057f0e12239c25536d',
  bounds: '6c778b2c721d3e301b87a4faa831b7aee1e1c64a',
  boundedTaa: '01936a42294b9c750bff7f88abebc195dea0611a',
  weather: 'ecbc350e8614abe8a2ce1ad880fd1c5a8c757d1b',
}

/** A treatment supplies only the feature factory imported by the road graph. The
 * source tape, masks, camera and physical/wide probes keep their own imports. */
export function selection(version: string, importer: string) {
  if (version === 'projected')
    return relative(process.cwd(), importer) === 'examples/rendering/graphics/recovery/survey.ts'
      ? resolve('examples/rendering/graphics/choices/projected.ts')
      : undefined
  if (
    version === 'baseline' ||
    relative(process.cwd(), importer) !== 'examples/rendering/graphics/scene.ts'
  )
    return undefined
  return resolve('examples/rendering/graphics/choices/' + version + '.ts')
}

export function revisionFor(version: string) {
  if (!Object.hasOwn(revisions, version)) throw Error('Unknown build ' + version)
  if (version === 'baseline' && driver.name === 'staged')
    return '5377662a17672d41605b62f0d627b11c3adcd26a'
  if (version === 'baseline' && driver.batchSize !== undefined)
    return 'ab39263772403b95d6b7671118c7c8e99ee2fe2e'
  return revisions[version]
}

/** A per-output comparison, fixed by the first resolve trials. Smaller outputs
 * retain their original history rule. The engine never reads the screen size
 * to pick a treatment. Each selected wrapper has its own script fingerprint. */
export function treatment(version: string, height?: Height) {
  revisionFor(version)
  if (version !== 'boundedTaa') return version
  if (!height) throw Error('Select the measured TAA resolution')
  return height === 1080 ? 'combined' : 'bounds'
}

/** Which prior image choice stayed enabled when varying the second factor? */
export function retained(version: string, height: Height, mode: Mode) {
  if (version === 'boundedTaa' && height === 1080 && mode === 'taa') return 'surface'
  if (version === 'weather' && (mode === 'native' || mode === 'spatial')) return 'bounds'
  if (version === 'coveredSky' && (mode === 'temporal' || mode === 'taa')) return 'covered'
  return null
}

export function sourceFor(version: string, height?: Height, validation?: string, timerPage?: string) {
  if (validation && (version !== 'baseline' || !/^[a-f0-9]{40}$/.test(validation)))
    throw Error('Bad validation revision')
  if (
    timerPage !== undefined &&
    ((!validation && version !== 'projected') || height !== 180 || !/^[a-f0-9]{40}$/.test(timerPage))
  )
    throw Error('Invalid timing page')
  const revision = validation ?? revisionFor(version)
  if (version === 'projected' && height !== 180) throw Error('Expected the slope fixture')
  const features = treatment(version, height)
  const changed = execFileSync(
    'git',
    [
      'diff',
      '--name-only',
      '-z',
      '--diff-filter=MD',
      revision,
      '--',
      'packages/rendering/src',
      'packages/engine/src',
      'examples/rendering/graphics/page.ts',
      ...(validation || version === 'projected' ? ['examples/rendering/graphics/recovery'] : []),
      'examples/rendering/graphics/choices',
    ],
    { encoding: 'utf8' },
  )
  const files = new Set(changed.split('\0').filter(Boolean))
  const info = {
    version,
    revision,
    script: '',
    ...(version === 'boundedTaa' && { features }),
    ...(timerPage && { timerPage }),
  }
  const plugin: Plugin = {
    name: 'measurement-source',
    setup(build) {
      if (version !== 'baseline') {
        const filter =
          version === 'projected'
            ? /^@everlight\/rendering\/material$/
            : /^@everlight\/rendering\/features$/
        build.onResolve({ filter }, ({ importer }) => {
          const path = selection(features, importer)
          return path ? { path } : undefined
        })
      }
      // Pin the *same* stopwatch for the two previously captured renderers.
      // Neither the fixture, its options nor the product sources come from it.
      if (timerPage) {
        build.onLoad(
          { filter: /\/graphics\/(?:page|option-page|hardware|recovery\/elapsed)\.ts$/ },
          ({ path }) => {
            const file = relative(process.cwd(), path)
            if (
              ![
                'examples/rendering/graphics/page.ts',
                'examples/rendering/graphics/recovery/elapsed.ts',
                'examples/rendering/graphics/hardware.ts',
                'examples/rendering/graphics/option-page.ts',
              ].includes(file)
            )
              return
            return { contents: execFileSync('git', ['show', timerPage + ':' + file]), loader: 'ts' }
          },
        )
      }
      if (files.size)
        build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
          const file = relative(process.cwd(), path)
          if (!files.has(file)) return
          return { contents: execFileSync('git', ['show', revision + ':' + file]), loader: 'ts' }
        })
      build.onEnd(({ outputFiles, errors }) => {
        if (errors.length || !outputFiles?.length) return
        const script = outputFiles[0].text.replace(/\/\/# sourceMappingURL=[^\n]*\n?$/, '')
        info.script = digest(script)
      })
    },
  }
  return { info, plugin }
}
