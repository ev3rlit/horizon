import { z } from 'zod'
import { fault } from '../../ir/fault'

const name = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
const unit = z.number().min(0).max(1)
const color = z.tuple([unit, unit, unit])
const channel = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('constant'), name, value: z.union([unit, color]) }),
  z.strictObject({ op: z.literal('multiply'), name, in1: name, in2: name }),
  z.strictObject({ op: z.literal('mix'), name, fg: name, bg: name, mix: name }),
])
const schema = z.strictObject({
  nodes: z.array(channel).min(1).max(1024),
  surface: z.strictObject({ base_color: name, specular_roughness: name, metalness: name }),
})
export type MaterialXGraph = z.output<typeof schema>
type Type = 'float' | 'color3'
const invalid = (path: (string | number)[] = []): never => {
  throw fault(
    'materialExportUnsupported',
    path,
    'Expected the ordered MaterialX constant, multiply, mix and standard_surface subset.',
  )
}

/** A closed MaterialX 1.38 profile. All dependencies are earlier, named and type checked. */
export function writeMaterialX(graph: MaterialXGraph): string {
  const parsed = schema.safeParse(graph)
  if (!parsed.success)
    return invalid(parsed.error.issues[0].path.map((k) => (typeof k === 'number' ? k : String(k))))
  const { nodes, surface } = parsed.data
  const output = ['<materialx version="1.38">']
  const types = new Map<string, Type>()
  function input(key: string, ref: string, type: Type) {
    if (types.get(ref) !== type) invalid([ref, key])
    return '    <input name="' + key + '" type="' + type + '" nodename="' + ref + '" />'
  }
  for (const [i, node] of nodes.entries()) {
    if (types.has(node.name) || ['surface', 'material'].includes(node.name))
      invalid(['nodes', i, 'name'])
    const type =
      node.op === 'constant'
        ? typeof node.value === 'number'
          ? 'float'
          : 'color3'
        : types.get(node.op === 'mix' ? node.fg : node.in1)
    if (!type) return invalid(['nodes', i])
    output.push('  <' + node.op + ' name="' + node.name + '" type="' + type + '">')
    if (node.op === 'constant') {
      const text = typeof node.value === 'number' ? String(node.value) : node.value.join(', ')
      output.push('    <input name="value" type="' + type + '" value="' + text + '" />')
    } else if (node.op === 'multiply')
      output.push(input('in1', node.in1, type), input('in2', node.in2, type))
    else
      output.push(
        input('fg', node.fg, type),
        input('bg', node.bg, type),
        input('mix', node.mix, 'float'),
      )
    output.push('  </' + node.op + '>')
    types.set(node.name, type)
  }
  output.push(
    '  <standard_surface name="surface" type="surfaceshader">',
    input('base_color', surface.base_color, 'color3'),
    input('specular_roughness', surface.specular_roughness, 'float'),
    input('metalness', surface.metalness, 'float'),
    '  </standard_surface>',
    '  <surfacematerial name="material" type="material">',
    '    <input name="surfaceshader" type="surfaceshader" nodename="surface" />',
    '  </surfacematerial>',
    '</materialx>',
  )
  return output.join('\n')
}

/** Reopen a document in this exact profile. Extra attributes, unrecognized elements and directives are rejected. */
export function readMaterialX(xml: string): MaterialXGraph {
  if (xml.length > 1_000_000) return invalid()
  const nodes: unknown[] = []
  let surface: unknown
  const compact = (s: string) => s.trim().replace(/>\s+</g, '><')
  const source = compact(xml)
  for (const match of source.matchAll(
    /<(constant|multiply|mix|standard_surface) name="(\w+)" type="(\w+)">((?:<input [^<>]*\/>)+)<\/\1>/g,
  )) {
    const [, op, id, type, body] = match
    const values = Object.fromEntries(
      [...body.matchAll(/<input name="(\w+)" type="\w+" (?:value|nodename)="([^"<>]+)" \/>/g)].map(
        (m) => [m[1], m[2]],
      ),
    )
    if (op === 'standard_surface') surface = values
    else if (op === 'constant' && values.value !== undefined)
      nodes.push({
        op,
        name: id,
        value: type === 'float' ? Number(values.value) : values.value.split(',').map(Number),
      })
    else nodes.push({ op, name: id, ...values })
  }
  const result = schema.safeParse({ nodes, surface })
  if (!result.success || compact(writeMaterialX(result.data)) !== source) return invalid()
  return result.data
}
