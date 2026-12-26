import type { Document, Id, Implementation, Material, Module, Plan, Slot } from '../ir/types'
import { closure, fillers, withMaterial, type Library } from './closure'
import { fail, failAt, type Origin, type Path } from './fault'
import { parseShader } from './parser'
import { numericType, show, type Type } from './semantics'
import type * as S from './syntax'

/** One text with the declarations it holds. */
export type Part = Readonly<{
  id: Id
  origin: Origin
  unit: S.Unit
  module?: Module
}>

type Listed = keyof Pick<Implementation, 'modules' | 'slots' | 'passes' | 'resources'>

type Places = Readonly<Record<Listed, ReadonlyMap<Id, Path>>>
const places = new WeakMap<Plan, Places>()

/** Path of a declaration inside the document, so that an error points at its source. */
export function locate(plan: Plan, kind: Listed, id: Id): Path {
  let known = places.get(plan)
  if (!known) places.set(plan, (known = findPlaces(plan)))
  return known[kind].get(id) ?? [kind, id]
}
/** What the plan uses comes before what other implementations declare. */
function findPlaces({ document: { features, materials }, selected }: Plan): Places {
  const chosen = new Map(selected.map((item) => [item.feature, item.implementation]))
  const found: Record<Listed, Map<Id, Path>> = {
    modules: new Map(),
    slots: new Map(),
    passes: new Map(),
    resources: new Map(),
  }
  const add = (kind: Listed, id: Id, path: Path) => {
    if (!found[kind].has(id)) found[kind].set(id, path)
  }
  const kinds = Object.keys(found) as Listed[]
  for (const only of [true, false])
    features.forEach((feature, i) =>
      feature.implementations.forEach((implementation, k) => {
        if (only && chosen.get(feature.id) !== implementation.id) return
        for (const kind of kinds)
          implementation[kind]?.forEach((item, at) =>
            add(kind, item.id, ['features', i, 'implementations', k, kind, at]),
          )
      }),
    )
  materials.forEach((material, i) =>
    material.modules.forEach((item, at) => add('modules', item.id, ['materials', i, 'modules', at])),
  )
  return found
}

const parsed = new WeakMap<object, S.Unit>()

function read(owner: object, code: string, origin: Origin): S.Unit {
  const known = parsed.get(owner)
  if (known) return known
  const unit = parseShader(code, origin)
  for (const declaration of unit.declarations) rejectInterface(declaration, origin)
  parsed.set(owner, unit)
  return unit
}

/** Bindings come from `reads`, `uniforms` and `samplers`, never from the text. */
function rejectInterface(declaration: S.Declaration, origin: Origin) {
  if (declaration.kind !== 'var') return
  const { name, space, attributes, at } = declaration
  if (attributes.length || (space !== 'private' && space !== 'workgroup'))
    failAt('declaredBinding', origin, at, `Declare ${name} in reads, uniforms or samplers instead`, {
      name,
    })
}
const stages = ['vertex', 'fragment', 'compute']
export const stageOf = (declaration: S.Function): string | undefined =>
  declaration.attributes.find((item) => stages.includes(item.name))?.name

function readModule(module: Module, plan: Plan): Part {
  const origin = { id: module.id, path: [...locate(plan, 'modules', module.id), 'code'] }
  const unit = read(module, module.code, origin)
  for (const item of unit.declarations)
    if (item.kind === 'function' && stageOf(item))
      failAt('entryPoint', origin, item.at, `Only a pass may have an entry point like ${item.name}`)
  return { id: module.id, origin, unit, module }
}

/** The function a slot promises, read from its signature and fallback. */
export type SlotFunction = Readonly<{ slot: Slot; part: Part; declaration: S.Function }>

function readSlot(slot: Slot, plan: Plan): SlotFunction {
  // The fallback starts on the second line of the text that is parsed.
  const path = [...locate(plan, 'slots', slot.id), 'fallback']
  const origin = { id: slot.id, path, skip: 1 }
  const unit = read(slot, `${slot.signature.trim()} {\n${slot.fallback}\n}`, origin)
  const [declaration] = unit.declarations
  if (unit.declarations.length !== 1 || declaration.kind !== 'function' || declaration.attributes.length)
    fail('slotSignature', [...path.slice(0, -1), 'signature'], `${slot.id} needs one plain function`, {
      slot: slot.id,
    })
  return { slot, part: { id: slot.id, origin, unit }, declaration }
}

/** `vec3<f32>` and `vec3f` are the same promise. */
function typeText(type: S.Name | undefined): string {
  if (!type) return 'nothing'
  const numeric = numericType(type.name)
  const [item] = type.template ?? []
  const of = numeric?.of ?? (numeric && item?.kind === 'name' ? item.name : undefined)
  if (numeric && of) return show({ ...numeric, of } as Type)
  const inner = type.template?.map((part) =>
    part.kind === 'name' ? typeText(part) : part.kind === 'literal' ? String(part.value) : '?',
  )
  return inner ? `${type.name}<${inner.join(', ')}>` : type.name
}
export const signatureText = (declaration: S.Function) =>
  `fn ${declaration.name}(${declaration.params.map((param) => typeText(param.type)).join(', ')}) -> ${typeText(declaration.result)}`

/** The modules and slots behind one program, before unused functions are removed. */
export type Closure = Readonly<{
  parts: readonly Part[]
  slots: readonly SlotFunction[]
  /** Ids a part may refer to: its own and those it uses, but not what fills a slot. */
  visible(id: Id): ReadonlySet<Id>
}>

const libraries = new WeakMap<Plan, Library>()

/** Follows `uses` from a program through modules and slots, and reads what it reaches. */
export function closureOf(
  owner: Id,
  uses: readonly Id[],
  plan: Plan,
  material: Material | null,
  path: Path,
): Closure {
  let shared = libraries.get(plan)
  if (!shared) {
    shared = {
      modules: new Map(plan.modules.map((module) => [module.id, module])),
      slots: new Map(plan.slots.map((slot) => [slot.id, slot])),
      fillers: fillers(plan.modules.map((item) => ({ item, path: locate(plan, 'modules', item.id) }))),
    }
    libraries.set(plan, shared)
  }
  const place = material ? ['materials', plan.document.materials.indexOf(material)] : []
  const library = withMaterial(shared, material, place)
  const reached = closure(library, uses, [...path, 'uses'], owner)
  const parts = new Map<Id, Part>()
  for (const module of reached.modules) {
    for (const need of module.needs ?? [])
      if (!plan.capabilities.supports.includes(need))
        fail(
          'capability',
          [...locate(plan, 'modules', module.id), 'needs'],
          `${module.id} needs ${need}`,
          {
            module: module.id,
            capability: need,
          },
        )
    parts.set(module.id, readModule(module, plan))
  }
  const slots = reached.slots.map((slot) => readSlot(slot, plan))
  for (const promise of slots) {
    const filler = library.fillers.get(promise.slot.id)
    if (filler) checkFiller(parts.get(filler.id)!, promise)
    else parts.set(promise.slot.id, promise.part)
  }

  const visibility = new Map<Id, ReadonlySet<Id>>()
  const usesOf = (id: Id) => (library.modules.get(id) ?? library.slots.get(id))?.uses ?? []
  const visible = (id: Id): ReadonlySet<Id> => {
    const known = visibility.get(id)
    if (known) return known
    const seen = new Set<Id>([id])
    const queue = [...(id === owner ? uses : usesOf(id))]
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(...usesOf(next))
    }
    visibility.set(id, seen)
    return seen
  }
  return { parts: [...parts.values()], slots, visible }
}

function checkFiller(part: Part, { slot, declaration }: SlotFunction) {
  const given = part.unit.declarations.find((item) => item.name === declaration.name)
  if (given?.kind !== 'function')
    fail(
      'slotSignature',
      part.origin.path,
      `${part.id} fills ${slot.id} but has no function ${declaration.name}`,
      {
        slot: slot.id,
        module: part.id,
      },
    )
  const [wanted, found] = [signatureText(declaration), signatureText(given)]
  if (wanted !== found)
    failAt(
      'slotSignature',
      part.origin,
      given.at,
      `${slot.id} needs \`${wanted}\` but this is \`${found}\``,
      {
        slot: slot.id,
        expected: wanted,
        given: found,
      },
    )
}

/** Reads the text that belongs to one pass. */
export function readProgram(program: object & { code: string }, id: Id, path: Path): Part {
  const origin = { id, path: [...path, 'code'] }
  return { id, origin, unit: read(program, program.code, origin) }
}

/** Finds a material by id. */
export function findMaterial(document: Document, id: Id): Material {
  const found = document.materials.find((material) => material.id === id)
  return found ?? fail('unknownMaterial', ['materials'], `There is no material ${id}`, { material: id })
}
