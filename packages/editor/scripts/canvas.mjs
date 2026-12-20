// Offline adapter for the same validator and transforms as the editor.
// File names are supplied by the caller, never by a recipe.
import { readFile, writeFile } from 'node:fs/promises'
import { declarationSource, declarationWriter } from '../../../src/engine/authoring.ts'
import { asIssue, EngineFault } from '../../../src/engine/result.ts'
import { CanvasLibrary, declareCanvas, standalone, nameOf } from '../src/panels/recipes.ts'
import { readKit, selectKit } from '../src/panels/library.ts'
import { PanelRegistry } from '../src/model/registry.ts'
import { refs } from '../src/model/workspace.ts'
const format = (file) => (/\.ya?ml$/i.test(file) ? 'yaml' : 'json')
async function load(file) {
  const doc = declarationSource(await readFile(file, 'utf8'), format(file), file).read()
  if (!doc.ok) throw new EngineFault(doc.error)
  return doc.value
}
try {
  const [action, input, ...args] = process.argv.slice(2)
  if (!input || !['check', 'tabs'].includes(action) || (action === 'tabs' && args.length < 2))
    throw Error('canvas check file [base ...] | canvas tabs file output new-id [base ...]')
  const data = await load(input)
  const kit = data?.kind === 'everlight.library' ? readKit(data) : undefined
  const registry = new PanelRegistry(kit?.panels)
  const extra = action === 'tabs' ? args.slice(2) : args
  const canvases = kit?.canvases ?? [
    declareCanvas(data),
    ...(await Promise.all(extra.map(load))).map(declareCanvas),
  ]
  const library = new CanvasLibrary(canvases, registry)
  const describe = (definition) => {
    const plan = library.get(definition)
    return {
      source: nameOf(definition),
      result: nameOf(definition),
      tools: refs(plan.layout),
      inputs: plan.inputs,
      bindings: plan.bindings,
    }
  }
  if (action === 'check') {
    if (kit && args.length) throw Error('공유 파일의 의존성은 파일 안에 있어야 합니다.')
    const report = kit
      ? { panels: kit.panels.map(nameOf), canvases: canvases.map(describe), requires: kit.requires }
      : describe(canvases[0])
    console.log(JSON.stringify(report))
  } else {
    const [file, id] = args
    const definition =
      kit && (canvases.length !== 1 || extra.length)
        ? canvases.find((t) => nameOf(t) === extra[0])
        : canvases[0]
    if (!definition || (kit && extra.length > 1))
      throw Error('변환할 캔버스 ID와 버전을 지정하세요. ' + canvases.map(nameOf).join(', '))
    const plan = library.get(definition)
    const result = standalone(
      {
        ...plan,
        layout: { kind: 'tabs', active: 0, children: refs(plan.layout).map((ref) => ({ ref })) },
      },
      id,
      definition.title.slice(0, 60) + ' · 탭',
    )
    new CanvasLibrary([result], registry)
    const out = kit
      ? selectKit({ definitions: kit.panels, recipes: [result] }, 'canvas:' + nameOf(result))
      : result
    const encoded = declarationWriter(format(file))(out)
    if (!encoded.ok) throw new EngineFault(encoded.error)
    await writeFile(file, encoded.value, { flag: 'wx' })
    console.log(JSON.stringify({ ...describe(definition), result: nameOf(result) }))
  }
} catch (error) {
  console.error(JSON.stringify(asIssue(error, 'validation', 'canvas.invalid')))
  process.exitCode = 1
}
