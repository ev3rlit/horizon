// node --import tsx examples/procedural-modeling/gallery.ts <new directory> [recipe.json [value]]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { preview, type Image } from '../../packages/reference/src/film.js'
import { catalog, names, fromRecipe, recipeFor, type Name } from './gallery/catalog.js'
import { openProject } from './gallery/project.js'
import { snapshot } from './gallery/export.js'
import { frame, geometry, render } from './gallery/studio.js'
import { verifyGlb } from './p3-glb.js'

type Recipe = ReturnType<typeof recipeFor>
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
function save(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value) + '\n', { flag: 'wx' })
}

async function publish(root: string, recipe: Recipe, revision: number, authored = fromRecipe(recipe)) {
  const label = recipe.model + (revision ? '-edited' : '')
  const folder = join(root, label)
  mkdirSync(folder)
  const path = (suffix: string) => join(folder, label + '.' + suffix)
  save(path('recipe.json'), recipe)
  save(path('source.json'), authored.source)
  save(path('assets.json'), authored.assets)
  // Reopen the two files that an editor would receive, before baking the static delivery copy.
  const { artifact } = openProject(
    { source: read(path('source.json')), assets: read(path('assets.json')) },
    revision,
  )
  const out = snapshot(recipe.model, artifact)
  writeFileSync(path('glb'), out.file.bytes, { flag: 'wx' })
  const facts = await verifyGlb(out, readFileSync(path('glb')), out.file.report)
  save(path('glb.json'), out.file.report)
  const view = geometry(artifact)
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (const v of view.vertices)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], v[k])
      max[k] = Math.max(max[k], v[k])
    }
  const metrics = { label, recipe, ...facts, meshes: artifact.meshes.length, min, max }
  return { view, metrics, path }
}

type Item = Awaited<ReturnType<typeof publish>>
function sheet(cols: number, rows: number, size: number) {
  const gap = 6,
    width = cols * (size + gap) - gap,
    height = rows * (size + gap) - gap
  const rgb = new Float64Array(width * height * 3).fill(1)
  return {
    put(index: number, image: Image) {
      const left = (index % cols) * (size + gap),
        top = Math.floor(index / cols) * (size + gap)
      for (let y = 0; y < size; y++)
        rgb.set(image.rgb.subarray(y * size * 3, (y + 1) * size * 3), ((top + y) * width + left) * 3)
    },
    write(path: string) {
      writeFileSync(path, preview({ rgb, width, height }), { flag: 'wx' })
    },
  }
}

async function gallery(root: string, recipeFile?: string, value?: string) {
  const single: Recipe | undefined = recipeFile ? read(recipeFile) : undefined
  if (recipeFile && !single) throw Error('Expected a gallery recipe')
  if (single && value !== undefined) {
    if (!value.trim() || !Number.isFinite(Number(value)))
      throw Error('Expected a finite parameter value')
    single.value = Number(value)
  }
  const authored = single ? fromRecipe(single) : undefined
  const selected: readonly Name[] = single ? [single.model] : names
  const size = 640
  mkdirSync(root)
  const board = single ? undefined : sheet(3, 2, size)
  const summary: Item['metrics'][] = []
  for (const [index, id] of selected.entries()) {
    const first = await publish(root, single ?? recipeFor(id), 0, authored)
    const items = [first]
    if (!single) {
      const previous = read(first.path('recipe.json'))
      items.push(await publish(root, { ...previous, value: catalog[id].edited }, 1))
    }
    const camera = frame(
      items.map((x) => x.view),
      catalog[id].direction,
    )
    for (const item of items) {
      const image = render(item.view, camera, size)
      writeFileSync(item.path('png'), preview(image), { flag: 'wx' })
      if (item === first) board?.put(index, image)
      summary.push(item.metrics)
      console.log(
        item.metrics.label,
        item.metrics.placements,
        item.metrics.triangles,
        item.metrics.maxError,
      )
    }
  }
  board?.write(join(root, 'gallery.png'))
  save(join(root, 'summary.json'), summary)
}

if (import.meta.main) {
  const [dir, recipe, value, ...extra] = process.argv.slice(2)
  if (!dir || recipe === '' || extra.length)
    throw Error('gallery.ts <new directory> [recipe.json [value]]')
  await gallery(dir, recipe, value)
}
