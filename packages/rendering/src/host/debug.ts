import { select } from '../compile/select'
import { EngineFault } from '../engine'
import { fault } from '../ir/fault'
import type {
  DebugView,
  Document,
  Feature,
  Id,
  ImagePass,
  Plan,
  PresentPass,
  Texture,
} from '../ir/types'

/** Makes the document of a debug view: the same features, but instead of the final image it
 * presents what the expression of the view makes of one resource. */
export function debugDocument(document: Document, view: DebugView, resource: Texture): Document {
  for (const { id } of document.features)
    if (id === 'debug')
      throw fault('duplicateId', ['features', id], 'The feature id `debug` belongs to debug views.', {
        id,
      })
  const features = document.features.map((feature) => ({
    ...feature,
    implementations: feature.implementations.map((implementation) => ({
      ...implementation,
      passes: implementation.passes?.filter((pass) => pass.type !== 'present'),
    })),
  }))
  const presents = new Set(
    document.features.flatMap((feature) =>
      feature.implementations.flatMap((implementation) =>
        (implementation.passes ?? []).flatMap((pass) => (pass.type === 'present' ? [pass.id] : [])),
      ),
    ),
  )
  return {
    ...document,
    id: `${document.id}.debug`,
    features: [...features, debugFeature(view, resource)],
    ...(document.orders && {
      orders: document.orders
        .map((order) => ({ ...order, passes: order.passes.filter((id) => !presents.has(id)) }))
        .filter((order) => order.passes.length > 1),
    }),
  }
}

/** Lets a fault about the feature that `debugDocument` made point at the debug view, which is what
 * the author wrote. */
export function blameView(error: unknown, plan: Plan, view: DebugView): unknown {
  if (!(error instanceof EngineFault)) return error
  const { path, message = '', context } = error.data
  if (path[0] !== 'features' || path[1] !== plan.document.features.length) return error
  const code = path.includes('code')
  const place = select(plan.document, plan.capabilities).views.get(view.id)!.path
  const { line, column } = (context ?? {}) as { line?: number; column?: number }
  const inside = code && line !== undefined && column !== undefined && line >= showLine
  // The expression follows `return ` on its first line.
  const at = inside && {
    line: line - showLine + 1,
    column: line === showLine ? Math.max(1, column - showColumn) : column,
  }
  const text = message.replace(/^debug\.show:\d+:\d+ /, '')
  return new EngineFault({
    ...error.data,
    path: [...place, code ? 'show' : 'resource'],
    message: `${view.id}${at ? `:${at.line}:${at.column}` : ''} ${text}`,
    context: { ...context, ...(at || {}), view: view.id },
  })
}
/** Where the expression begins in what `showCode` returns. */
const showLine = 2
const showColumn = '  return '.length

function debugFeature(view: DebugView, resource: Texture): Feature {
  const show: ImagePass = {
    kind: 'pass',
    type: 'image',
    id: 'debug.show',
    description: view.description,
    reads: [
      {
        resource: resource.id,
        as: 'source',
        mip: view.mip ?? 0,
        ...(view.stage !== undefined && { stage: view.stage }),
      },
    ],
    writes: [{ resource: 'debug.color', as: 'color' }],
    samplers: { nearest: { filter: 'nearest' } },
    program: { ...(view.uses && { uses: view.uses }), code: showCode(view, resource) },
  }
  const present: PresentPass = {
    kind: 'pass',
    type: 'present',
    id: 'debug.present',
    from: 'debug.color',
  }
  return {
    kind: 'feature',
    id: 'debug',
    version: 1,
    category: 'debug',
    description: view.description,
    parameters: {},
    implementations: [
      {
        id: 'expression',
        resources: [
          {
            kind: 'texture',
            id: 'debug.color',
            format: 'rgba8unorm',
            size: { kind: 'relative', to: 'output', scale: [1, 1] },
            lifetime: { kind: 'frame' },
            meaning: 'display encoded colour',
          },
        ],
        passes: [show, present],
      },
    ],
  }
}

function showCode(view: DebugView, { format, shape = '2d' }: Texture): string {
  const layer = view.layer ?? 0
  const fetch = {
    '2d': 'textureLoad(source, texel, 0)',
    '2d-array': `textureLoad(source, texel, ${layer}, 0)`,
    '3d': `textureLoad(source, vec3i(texel, ${layer}), 0)`,
    cube: 'textureSampleLevel(source, nearest, direction, 0.0)',
  }[shape]
  const value = format.startsWith('depth')
    ? `vec4f(${fetch}, 0.0, 0.0, 1.0)`
    : format.endsWith('uint')
      ? `vec4f(${fetch})`
      : fetch
  // Faces in the order of the API: +x, -x, +y, -y, +z, -z.
  const direction = [
    'vec3f(1.0, -p.y, -p.x)',
    'vec3f(-1.0, -p.y, p.x)',
    'vec3f(p.x, 1.0, p.y)',
    'vec3f(p.x, -1.0, -p.y)',
    'vec3f(p.x, -p.y, 1.0)',
    'vec3f(-p.x, -p.y, -1.0)',
  ][layer]
  return [
    'fn show(value: vec4f, uv: vec2f) -> vec3f {',
    `  return ${view.show};`,
    '}',
    'fn kernel(id: vec3u) -> Out {',
    '  let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);',
    ...(shape === 'cube'
      ? ['  let p = uv * 2.0 - 1.0;', `  let direction = ${direction};`]
      : ['  let texel = vec2i(uv * vec2f(textureDimensions(source, 0).xy));']),
    `  return Out(vec4f(clamp(show(${value}, uv), vec3f(0.0), vec3f(1.0)), 1.0));`,
    '}',
  ].join('\n')
}

/** Finds a debug view among those that a plan offers. */
export function findDebugView(views: readonly DebugView[], id: Id): DebugView {
  const view = views.find((item) => item.id === id)
  if (!view)
    throw fault('unknownDebugView', ['views', id], `There is no debug view ${id}.`, {
      view: id,
      known: views.map((item) => item.id),
    })
  return view
}
