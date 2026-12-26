/** Small documents for shader tests: one pass, with only the parts a test names. */
import type {
  Capabilities,
  Document,
  Format,
  Material,
  Module,
  Pass,
  Plan,
  PlannedPass,
  Read,
  Resource,
  Slot,
} from '../src/ir/types'

const everything = { render: true, blend: true, filter: true, store: true }
const formats: Format[] = [
  ...(['r8unorm', 'rg8unorm', 'rgba8unorm', 'rgba16float', 'r32float', 'rgba32float'] as const),
  ...(['r32uint', 'rgba32uint', 'depth32float'] as const),
]
export const capabilities: Capabilities = {
  backend: 'test',
  supports: ['compute', 'storageWrite', 'indirect'],
  limits: {
    textureSize: 8192,
    textureSize3d: 2048,
    textureLayers: 256,
    sampledTextures: 16,
    samplers: 16,
    storageBuffers: 8,
    storageTextures: 4,
    uniformBytes: 16384,
    storageBytes: 1 << 27,
    colorAttachments: 8,
    colorBytes: 32,
  },
  formats: {
    ...Object.fromEntries(formats.map((format) => [format, everything])),
    r32float: { ...everything, filter: false },
    rgba32float: { ...everything, filter: false },
    'rgba8unorm-srgb': { ...everything, store: false },
  },
}

export type Setup = Readonly<{
  pass: Pass
  method?: PlannedPass['method']
  modules?: readonly Module[]
  slots?: readonly Slot[]
  resources?: readonly Resource[]
  materials?: readonly Material[]
  /** Ids of resources that nothing writes. */
  absent?: readonly string[]
  capabilities?: Capabilities
  /** Material of each program. */
  programs?: readonly (string | null)[]
}>

/** Makes the plan a planner would make for one pass. Every module's reads are listed. */
export function planOf(setup: Setup): Readonly<{ plan: Plan; planned: PlannedPass }> {
  const { pass, modules = [], slots = [], resources = [], materials = [], absent = [] } = setup
  const method =
    setup.method ??
    (pass.type === 'image' ? 'compute' : pass.type === 'compute' ? 'compute' : (pass.type as 'raster'))
  const reads: Read[] = [
    ...(pass.reads ?? []),
    ...[...modules, ...materials.flatMap((material) => material.modules)].flatMap(
      (module) => module.reads ?? [],
    ),
  ]
  const planned: PlannedPass = {
    pass,
    feature: 'test',
    method,
    after: [],
    reads: reads.map((read) => ({
      read,
      from: absent.includes(read.resource) ? null : { resource: read.resource, version: 1 },
    })),
    writes: (pass.writes ?? []).map((write) => ({
      write,
      to: { resource: write.resource, version: 1 },
      load: 'discard' as const,
    })),
    programs: (setup.programs ?? [null]).map((material) => ({ material, key: material ?? '' })),
  }
  const document: Document = {
    kind: 'rendering',
    version: 1,
    id: 'test',
    materials,
    features: [
      {
        kind: 'feature',
        id: 'test',
        version: 1,
        category: 'test',
        description: 'Test',
        parameters: {},
        implementations: [{ id: 'main', resources, passes: [pass], modules, slots }],
      },
    ],
  }
  const plan: Plan = {
    document,
    capabilities: setup.capabilities ?? capabilities,
    hash: '',
    passes: [planned],
    resources: resources
      .filter(({ id }) => !absent.includes(id))
      .map((resource) => ({
        resource,
        feature: 'test',
        writers: [],
        readers: [],
        first: 0,
        last: 0,
        slot: null,
        copies: 1,
      })),
    cycles: [],
    levers: [],
    views: [],
    modules,
    slots,
    selected: [{ feature: 'test', implementation: 'main', rejected: [] }],
    culled: [],
    notes: [],
  }
  return { plan, planned }
}

export const module = (id: string, code: string, more: Partial<Module> = {}): Module => ({
  kind: 'module',
  id,
  description: id,
  code,
  ...more,
})
export const texture = (
  id: string,
  format: Format = 'rgba16float',
  more: Partial<Extract<Resource, { kind: 'texture' }>> = {},
): Resource => ({
  kind: 'texture',
  id,
  format,
  size: { kind: 'fixed', width: 8, height: 8 },
  lifetime: { kind: 'transient' },
  ...more,
})
/** An image pass that writes `out.color` as `color`. */
export const image = (code: string, more: Partial<Extract<Pass, { type: 'image' }>> = {}): Pass => ({
  kind: 'pass',
  type: 'image',
  id: 'test.pass',
  writes: [{ resource: 'out.color', as: 'color' }],
  program: { code },
  ...more,
})
