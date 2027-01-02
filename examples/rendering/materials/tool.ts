import { z } from 'zod'
import { defineFeature, library } from 'everlight-engine/composition'
import { asIssue, err, issue, ok } from 'everlight-engine/result'
import { compileSource } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import {
  materialSource,
  materialExportLoss,
  evaluateMaterialTransfer,
  materialTransferSampler,
  type MaterialGraphFile,
  createMaterialGraph,
  createGraphEvaluator,
  type MaterialToolRequest,
  materialGraphCommandSchema,
  materialInputDefaults,
  type MaterialDefinition,
  finishOptions,
  locateMaterialError,
  materialSourceInfo,
  editMaterialSource,
  bakeMaterial,
  materialSamples,
  compareMaterial,
  exportMaterialMap,
  exportMaterialShader,
  searchMaterials,
  planMaterial,
  type MaterialTrial,
  type MaterialPlan,
  type MaterialTool,
} from '@everlight/rendering/material'
import { functions, functionPalette } from '../../../libraries/materials/recipes'
import { studio } from './studio'

export const materialAuthoring = {
  create: createMaterialGraph,
  schema: materialGraphCommandSchema,
  inputs: materialInputDefaults,
  palette: functionPalette,
}

export function materialLibrary(
  trace?: (plan: MaterialPlan) => void,
  definitions?: readonly MaterialDefinition[],
) {
  const finishes = materialSource({ functions, trace, definitions })
  return library({
    'room@1': defineFeature(z.strictObject({}), () => studio('room')),
    'finish@1': finishes.entry,
  })
}
const reject = (code: string, message: string) =>
  err(issue('render.material.' + code, { phase: 'validation', kind: 'rejection', message }))
const encode = (text: string) => new TextEncoder().encode(text)
const srgb = (x: number) =>
  Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))

/** A single project host for the inspector and CLI. Only registered constructors can generate code. */
export const materialTool: MaterialTool = (request) => runMaterial(request)

/** Each editor worker owns exactly two bounded register caches. A new session starts cold. */
export function createMaterialPreviewTool(): MaterialTool {
  const draft = createGraphEvaluator(),
    final = createGraphEvaluator()
  return (request) => {
    const evaluator = request.resolution === 32 ? draft : request.resolution === 112 ? final : undefined
    return runMaterial(request, request.action === 'bake' ? evaluator : undefined)
  }
}
async function runMaterial(
  request: MaterialToolRequest,
  evaluator?: ReturnType<typeof createGraphEvaluator>,
): ReturnType<MaterialTool> {
  try {
    const { action, finish, signal, reference, format = 'png' } = request
    signal?.throwIfAborted()
    const input = typeof request.source === 'string' ? JSON.parse(request.source) : request.source
    const saved =
      input?.kind === 'material.graph'
        ? createMaterialGraph({ source: input, finish, functions, palette: functionPalette }).read()
        : undefined
    if (saved && request.expectedDigest !== undefined && request.expectedDigest !== saved.digest)
      return reject('stale', 'Graph or dependency revision changed')
    if (saved && request.definitions !== undefined)
      return reject('definitions', 'A saved graph already owns its dependencies')
    const definitions = request.definitions ?? saved?.definitions
    if (saved)
      request = {
        ...request,
        source: saved.source,
        definitions,
        expectedDigest: request.expectedDigest === saved.digest ? undefined : request.expectedDigest,
      }
    const packageSource = (source: unknown) =>
      saved || definitions?.length
        ? {
            kind: 'material.graph',
            version: 1,
            source,
            finish,
            definitions,
            ...(saved?.catalog && { catalog: saved.catalog }),
          }
        : source
    const info =
      action === 'edit'
        ? editMaterialSource(request)
        : materialSourceInfo(request.source, finish, request.call)
    if (
      action !== 'edit' &&
      request.expectedDigest !== undefined &&
      info.digest !== request.expectedDigest
    )
      return reject('stale', 'Stale source selection')
    const source = 'source' in info ? info.source : request.source
    const plans = new Map<string, MaterialPlan>()
    const lib = materialLibrary((p) => plans.set(p.id, p), definitions)
    const capabilities = createRecordingDevice().capabilities
    const compiled = compileSource(source, lib, capabilities)
    if (!compiled.ok) return err(locateMaterialError(compiled.error))
    const plan = plans.get(finish)
    if (!plan) return reject('finish', 'Unknown finish')
    const width = request.resolution ?? reference?.width ?? 64,
      height = request.resolution ?? reference?.height ?? 64
    const binding = saved?.catalog
    if (binding?.extentM === null)
      return reject('extent', binding.use + ' requires verified width and height in metres')
    const extentM = binding?.extentM ?? request.extentM ?? reference?.extentM ?? ([1.15, 1.15] as const)
    if (
      !extentM.every((x) => Number.isFinite(x) && x > 0) ||
      [request.extentM, reference?.extentM].some(
        (v) => v && (v[0] !== extentM[0] || v[1] !== extentM[1]),
      )
    )
      return reject('extent', 'Incompatible physical extent in metres')
    if (/^catalog\.(ph|x)\./.test(finish)) {
      if (!saved) return reject('catalog', 'Catalog material needs a complete graph')
      const { validateCatalogFile } = await import('../../../libraries/materials/catalog/index.js')
      validateCatalogFile(packageSource(source) as MaterialGraphFile)
    }
    const revision =
      saved && action === 'edit'
        ? createMaterialGraph({
            source: packageSource(source),
            functions,
            palette: functionPalette,
          }).read().digest
        : (saved?.digest ?? info.digest)
    if (binding && action === 'export' && !['json', 'yaml', 'typescript'].includes(format)) {
      const loss = materialExportLoss(
        revision,
        format,
        width,
        {
          ...Object.fromEntries(
            (plan.steps.at(-1)?.reads ?? []).map((key) => [
              key,
              request.inputs?.[key] ?? (materialInputDefaults as Record<string, number>)[key],
            ]),
          ),
          ...request.inputs,
        },
        binding.response ?? [],
        request.output,
        height,
      )
      if (request.acceptLoss !== loss.approval) return reject('loss', JSON.stringify(loss))
    }
    const { candidates, selected } = planMaterial(finish, plan.surface, {
      mode: 'auto',
      width,
      height,
      extentM,
      capabilities,
      visiblePixels: width * height,
      frames: 1,
      budgetBytes: 64 * 1024 * 1024,
    })
    const details = {
      estimates: {
        candidates,
        selected,
        profile: capabilities.backend,
        frames: 1,
        visiblePixels: width * height,
      },
      ...info,
      digest: revision,
      extentM,
      ...(binding?.optics && {
        boundaryResponse: evaluateMaterialTransfer(binding.optics).map(
          ({ wavelengthNm, reflected, transmitted, scattered, absorbed, remaining }) => ({
            wavelengthNm,
            reflected,
            transmitted,
            scattered,
            absorbed,
            remaining,
          }),
        ),
      }),
      ...(saved && 'source' in info && { source: packageSource(source) }),
      steps: plan.steps.length,
      origins: plan.origins,
      reads: plan.steps.at(-1)?.reads,
    }
    if (action === 'inspect' || action === 'edit') return ok(details)
    const material = compiled.value.document.materials.find((m) => m.id === finish)!
    if (action === 'compile') return ok({ ...details, material, operations: plan.steps })
    if (
      action === 'export' &&
      format !== 'png' &&
      format !== 'exr' &&
      format !== 'ktx2' &&
      format !== 'glb'
    ) {
      const text = JSON.stringify(packageSource(compiled.value.source), null, 2)
      if (format === 'json' || format === 'yaml' || format === 'typescript')
        return ok({
          ...details,
          format,
          bytes: encode(
            format === 'typescript' ? 'export default ' + text + ' as const\n' : text + '\n',
          ),
        })
      if (format === 'wgsl' || format === 'glsl')
        return ok({ ...details, format, ...exportMaterialShader(compiled.value.plan, finish, format) })
      return reject(
        'unsupported',
        'This graph requires functions outside the requested interchange profile.',
      )
    }
    const grid = {
      width,
      height,
      extentM,
      inputs: { ...materialInputDefaults, ...request.inputs },
      signal,
    }
    if (action === 'optimize') {
      if (!reference) return reject('reference', 'A measured reference is required')
      const sand = info.calls.some((c) => c.use === 'sand@1')
      const recipes = materialSource({ functions, definitions })
      const original = compiled.value.source
      const proposals = new Map<string, unknown>()
      function propose(trial: MaterialTrial) {
        // A proposal is a replayable edit of the finish, never an opaque shader or closure.
        const candidate = structuredClone(original)
        const entry = candidate.program.compose.find(
          (c) => c.use === 'finish@1' && c.options.id === finish,
        )!
        const options = finishOptions.parse(entry.options)
        const used = new Set(info.calls.map((c) => c.as))
        const name = (key: string) => {
          while (used.has(key)) key += 'X'
          used.add(key)
          return key
        }
        let from = options.out
        if (trial.structure === 'crystal') {
          const as = name('grains')
          options.body.compose.push({
            use: 'crystalSand@1',
            options: { as, amount: trial.values.amount, seed: trial.seed },
          })
          from = { ref: as }
        } else if (trial.structure === 'peel') {
          const as = name('exposed')
          options.body.compose.push({
            use: 'peel@1',
            options: { as, from, amount: trial.values.amount, seed: trial.seed },
          })
          from = { ref: as }
        }
        const as = name('grade')
        options.body.compose.push({ use: 'tint@1', options: { as, from, gain: trial.values.gain } })
        options.out = { ref: as }
        entry.options = options
        const resolved = recipes.resolve(options)
        if (!resolved.ok) throw new Error(resolved.error.code)
        proposals.set(trial.id, packageSource(candidate))
        return { plan: resolved.value, bytes: encode(JSON.stringify(candidate)).byteLength }
      }
      const search = await searchMaterials(
        {
          sourceDigest: info.digest,
          structures: sand ? ['wind', 'crystal'] : ['base', 'peel'],
          slotsPerOrder: 6,
          parameters: { gain: { value: 0.9, min: 0.5, max: 1 }, amount: { value: 0.7, min: 0, max: 1 } },
        },
        (t) => {
          signal?.throwIfAborted()
          const trial = propose(t)
          const tile = bakeMaterial(trial.plan.surface, grid)
          return {
            report: compareMaterial(reference, materialSamples(tile, extentM)),
            bytes: trial.bytes,
            operations: trial.plan.steps.length,
            memoryBytes: width * height * 64,
          }
        },
      )
      signal?.throwIfAborted()
      const first = search.selected ?? search.bestProxy
      return ok({ ...details, search, ...(first && { proposal: proposals.get(first.id) }) })
    }
    const start = performance.now()
    const tile = evaluator ? evaluator.sample(plan, grid) : bakeMaterial(plan.surface, grid)
    const cpuMs = performance.now() - start
    if (action === 'export' && format === 'glb') {
      if (!binding || !request.output)
        return reject('unsupported', 'Choose a catalog graph and a GLB destination')
      const { exportCatalogGlb } = await import('../../../libraries/materials/catalog/static-glb.js')
      return ok({
        ...details,
        format,
        bytes: exportCatalogGlb(
          packageSource(source) as MaterialGraphFile,
          tile,
          revision,
          request.output,
        ),
      })
    }
    if (action === 'benchmark') {
      if (!reference) return reject('reference', 'A measured reference is required')
      return ok({ ...details, report: compareMaterial(reference, materialSamples(tile, extentM)) })
    }
    if (action === 'profile')
      return ok({ ...details, width, height, cpuMs, gpuMs: null, memoryBytes: width * height * 64 })
    if (action === 'export' && (format === 'png' || format === 'exr' || format === 'ktx2')) {
      const encoding = format === 'png' ? 'srgb' : 'linear'
      return ok({
        ...details,
        format,
        encoding,
        channel: 'baseColor',
        bytes: exportMaterialMap({ format, width, height, rgba: tile.planes[0], encoding }),
      })
    }
    const rgba = Array.from(tile.planes[0], (x, i) => (i % 4 === 3 ? Math.round(255 * x) : srgb(x)))
    return ok({
      ...details,
      ...(binding?.optics && {
        opticalResponse: materialTransferSampler(
          binding.optics,
          tile,
        )(Math.floor(height / 2) * width + Math.floor(width / 2)).paths.map(
          ({ wavelengthNm, reflected, transmitted, scattered, absorbed, remaining }) => ({
            wavelengthNm,
            reflected,
            transmitted,
            scattered,
            absorbed,
            remaining,
          }),
        ),
      }),
      preview: { width, height, rgba },
      ...(evaluator && { evaluation: evaluator.status() }),
      ...(action === 'bake' && {
        planes: tile.planes,
        extentM,
        renderDocument: compiled.value.document,
      }),
    })
  } catch (e) {
    return err(asIssue(e, 'runtime', 'render.material.tool'))
  }
}
