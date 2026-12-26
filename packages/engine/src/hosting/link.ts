import { freeze, sameData } from '../declarations.js'
import { linkTiming } from './timing.js'
import type { Actions } from '../network/actions.js'
import type { Column } from '../network/index.js'
import { bindNetwork, readNetwork } from '../network/link.js'
import { asIssue, issue, type EngineIssue, type SourcePath } from '../result.js'
import { linkWorlds, type LinkedWorld } from '../worlds/definition.js'
import { assemble, rejectLink, type RoomDefinition, type RoomFragments } from './definition.js'

function located(error: EngineIssue, prefix: SourcePath): EngineIssue {
  return {
    ...error,
    path: [...prefix, ...error.path],
    ...(error.cause && { cause: located(error.cause, prefix) }),
  }
}

function worlds(input: unknown) {
  try {
    return linkWorlds(input)
  } catch (error) {
    const cause = located(asIssue(error, 'compile'), ['project'])
    rejectLink(cause.code === 'processor.missing' ? 'unsupported' : 'invalid', cause.path, cause)
  }
}

function validatePolicy<T>(name: string, origin: SourcePath, run: () => T): T {
  try {
    return run()
  } catch (error) {
    const cause = located(asIssue(error, 'compile'), ['replications', name])
    rejectLink(cause.path[2] === 'game' ? 'game' : 'field', [...origin, 'replication'], cause)
  }
}

function describe(
  { spec }: RoomDefinition,
  definition: LinkedWorld,
  network: ReturnType<typeof bindNetwork>,
  hasRoutes: boolean,
) {
  const clock = definition.spec.clock
  return freeze({
    ...spec,
    clock,
    ...(spec.timing && {
      group: {
        automatic: clock.source !== 'manual',
        joint: clock.source === 'manual',
        replay: true,
        levels: spec.timing.levels.length,
        simultaneous: spec.timing.simultaneous.length,
      },
    }),
    open: spec.recovery === 'volatile' && !spec.timing && !hasRoutes && clock.source === 'manual',
    attach: !spec.commands,
    watch: true,
    writable: !!spec.commands,
    recoverable: spec.recovery === 'durable',
    contracts: (network.ir.contracts ?? []).map(({ id, version }) => ({ id, version })),
    fields: [...network.fields.values()].map(({ name, audience }) => ({
      name,
      audience: audience ? [...audience] : null,
    })),
    checksAtBinding: ['instance', 'generation', 'clock', 'owner'],
  })
}

export type HostingReport = ReturnType<typeof describe>
export type LinkedRoom = RoomDefinition & {
  definition: LinkedWorld
  fields: ReadonlyMap<string, Column>
  actions: Actions
  policy: ReturnType<typeof readNetwork>
  timing?: ReturnType<typeof linkTiming>
  report: HostingReport
}

/** Resolve a room declaration against validated project and Network plans without starting a game. */
export function linkHosting(
  rooms: RoomFragments,
  input: unknown,
  replications: Readonly<Record<string, unknown>>,
) {
  const declarations = assemble(rooms)
  const project = worlds(input)
  const policies = new Map<string, ReturnType<typeof bindNetwork>>()
  const linked = new Map<string, LinkedRoom>()
  for (const declaration of declarations) {
    const { spec, paths } = declaration
    const { owner, driver, publish, recovery } = spec
    if (owner !== 'worldRuntime')
      rejectLink('unsupported', paths.owner, undefined, { owner, supports: 'worldRuntime' })
    if (recovery !== 'volatile' && !(recovery === 'durable' && spec.commands && !project.customAlgebra))
      rejectLink('unsupported', paths.recovery, undefined, { recovery, supports: 'volatile' })
    if (publish.after !== 'step')
      rejectLink('unsupported', [...paths.publish, 'after'], undefined, {
        after: publish.after,
        supports: 'step',
      })

    let definition: LinkedWorld
    try {
      definition = project.definition(spec.world)
    } catch (error) {
      rejectLink('invalid', paths.world, located(asIssue(error), ['project']))
    }
    const clock = definition.spec.clock
    const source = ['project', ...definition.source]
    if (clock.mode !== 'fixed')
      rejectLink('unsupported', [...source, 'clock', 'mode'], undefined, { supports: 'fixed' })
    if (driver.source !== clock.source || driver.kind !== clock.source)
      rejectLink(
        'driver',
        paths.driver,
        issue('hosting.driver', {
          phase: 'compile',
          path: [...source, 'clock', 'source'],
        }),
        { required: clock.source },
      )

    if (spec.timing) {
      if (!spec.commands) rejectLink('unsupported', paths.timing!)
      const execution = definition.spec.execution
      if (clock.scale !== 1) rejectLink('unsupported', [...source, 'clock', 'scale'])
      if (execution.catchUp !== 'carry' || execution.visibility !== 'always')
        rejectLink('unsupported', [...source, 'execution'])
    }
    if (spec.commands) {
      if (!spec.timing && clock.source !== 'manual')
        rejectLink('unsupported', [...source, 'clock', 'source'], undefined, { supports: 'manual' })
      if (project.ir.routes.length) rejectLink('unsupported', ['project', 'routes'])
      // Processor readers can notify independently of the world's output buffer.
      // Timed worlds keep a fixed set of placements for this binding.
      if (definition.spec.game.processors?.length)
        rejectLink('unsupported', [...source, 'game', 'processors'])
      const placed = new Set(definition.spec.scenes.map((placement) => placement.scene))
      const scene = project.ir.scenes.findIndex(
        (entry) => placed.has(entry.id) && entry.game.processors?.length,
      )
      if (scene >= 0) rejectLink('unsupported', ['project', 'scenes', scene, 'game', 'processors'])
    }

    // A policy may name fields present in an unrelated game. Compare the
    // full normalized rules before binding directly to this world's plan.
    const name = publish.replication
    const at = ['replications', name]
    const cached = policies.get(name)
    const entry = replications && Object.getOwnPropertyDescriptor(replications, name)
    if (!entry || !('value' in entry))
      rejectLink('invalid', [...paths.publish, 'replication'], undefined, { name })
    const ir = cached?.ir ?? validatePolicy(name, paths.publish, () => readNetwork(entry.value))
    if (!sameData(definition.spec.game, ir.game))
      rejectLink(
        'game',
        [...source, 'game'],
        issue('hosting.game', { phase: 'compile', path: [...at, 'game'] }),
      )
    const network = cached ?? validatePolicy(name, paths.publish, () => bindNetwork(definition.plan, ir))
    policies.set(name, network)
    for (const [i, field] of network.ir.fields.entries()) {
      if (definition.plan.hasSample(field.signal))
        rejectLink('unsupported', [...at, 'fields', i, 'signal'], undefined, { requires: 'readSample' })
    }
    const report = describe(declaration, definition, network, project.ir.routes.length > 0)
    linked.set(
      spec.id,
      Object.freeze({
        ...declaration,
        definition,
        fields: network.fields,
        actions: network.actions,
        policy: network.ir,
        ...(spec.timing && {
          timing: linkTiming(spec.timing, paths.timing!, definition.plan, network.ir),
        }),
        report,
      }),
    )
  }
  return Object.freeze({
    project,
    report: Object.freeze([...linked.values()].map((room) => room.report)),
    room(id: string) {
      return linked.get(id) ?? rejectLink('invalid', ['rooms', id])
    },
  })
}
