/**
 * Command registry and service behind the everlight CLI, for running or adding commands in code.
 * @module
 */
import { packages } from './packages.js'
import { interfaceResource } from './interface.js'
import { schemaResources } from './schema-sets.js'
import { modelResource } from './model.js'
import { materialResource } from './material.js'
import { sourceReview } from './review.js'
import { roomResources } from './rooms.js'
import { streamingResources } from './streaming.js'
import { slots } from './slots.js'
import { saveResources } from './saves.js'
import { routes } from './routes.js'
import { telemetryResources } from './telemetry.js'
import { planResources } from './plan-explanations.js'
import { observations } from './observations.js'
import { outputs } from './outputs.js'
import { measure } from './measures.js'
import { inputResources } from './semantic-input.js'
import { field } from './fields.js'
import { spatial } from './spatial.js'
import { surfaces } from './surfaces.js'
import { controllers } from './controllers.js'
import { obstacleResource, obstacleGroups, moveQueries } from './obstacles.js'
import { inspection } from './inspection.js'
import { readouts } from './inspection-authoring.js'
import { audioGraphs } from './audio-graphs.js'
import { audioKnobs, audioEffects } from './audio-stage.js'
import { audioBuses, audioSpeakers } from './audio-graph-authoring.js'
import { musicResource } from './music.js'
import { musicStems, musicRoutes } from './music-authoring.js'
import { soundtracks } from './soundtracks.js'
import { emissions } from './emissions.js'
import { particleParts } from './vfx-particles.js'
import { vfxLayers } from './vfx-layers.js'
import { burstResource } from './vfx-sequence-authoring.js'
import { vfxSequences } from './vfx-sequences.js'
import { effectsVfx } from './vfx.js'
import { track } from './tracks.js'
import { clip } from './clips.js'
import { skeleton } from './skeletons.js'
import { rigs } from './rigs.js'
import { constraintResources } from './constraint-authoring.js'
import { jointResource } from './skeleton-authoring.js'
import { jointStep } from './joint-steps.js'
import { blendTree } from './blend-trees.js'
import { blendStops } from './blend-authoring.js'
import { channels } from './clip-authoring.js'
import { keyframes } from './track-authoring.js'
import { elevation } from './elevation.js'
import { coordinates } from './field-authoring.js'
import { commands } from './requests.js'
import { pipelines } from './pipeline.js'
import { errors } from './diagnostics.js'
import { failures } from './failures.js'
import { shell } from './completion.js'
import { discovery } from './discovery.js'
import { api, examples, guides } from './api.js'
import { bundles } from './bundles.js'
import { functions } from './functions.js'
import { declarations } from './declarations.js'
import { recording } from './recordings.js'
import { batchResources } from './batches.js'
import { effects, handlers } from './effect-authoring.js'
import { boosts } from './boosts.js'
import { reasonResources } from './reason-authoring.js'
import { triggerResources } from './triggers.js'
import { timers } from './timers.js'
import { testResources } from './testing.js'
import { trialResources } from './trials.js'
import { entity } from './entities.js'
import { domainResources } from './domains.js'
import { ui } from './ui.js'
import { localization } from './context-tools.js'
import { networkResources } from './network.js'
import { project } from './project.js'
import { runtimeResource } from './runtime-project.js'
import { catalog } from './query.js'
import { sessionResources } from './sessions.js'
import { worldResources } from './world.js'
import { cameraResources } from './cameras.js'
import { Registry, type Resource } from './registry.js'

export * from './protocol.js'
export { operationSchema, responseSchema } from './command-schema.js'
export * from './registry.js'
export type { ArgumentCondition } from './conditions.js'
export { execute } from './service.js'
export { inputResources, type InputHost } from './semantic-input.js'
export { createInterfaceRegistry, type InterfaceExchange, type InterfaceRequest } from './interface.js'

export function createRegistry(...extensions: Resource[]) {
  return new Registry(
    ...discovery,
    interfaceResource(),
    functions,
    api,
    bundles,
    guides,
    examples,
    ...schemaResources,
    packages,
    shell,
    commands,
    pipelines,
    errors,
    failures,
    entity,
    timers,
    ...triggerResources,
    effects,
    boosts,
    handlers,
    ...reasonResources(),
    ...observations,
    ...planResources,
    ...telemetryResources,
    outputs,
    measure,
    ...(extensions.some((resource) => resource.kind === 'input') ? [] : inputResources()),
    field,
    spatial,
    surfaces,
    controllers,
    obstacleResource,
    obstacleGroups,
    moveQueries,
    inspection,
    readouts,
    audioGraphs,
    audioBuses,
    audioSpeakers,
    audioKnobs,
    audioEffects,
    musicResource,
    musicStems,
    musicRoutes,
    soundtracks,
    effectsVfx,
    vfxSequences,
    burstResource,
    vfxLayers,
    ...particleParts,
    emissions,
    track,
    keyframes,
    clip,
    channels,
    blendTree,
    blendStops,
    skeleton,
    rigs,
    ...constraintResources,
    jointResource,
    jointStep,
    elevation,
    ...coordinates,
    routes,
    project,
    runtimeResource,
    catalog,
    ...declarations,
    recording,
    ...batchResources,
    ...trialResources,
    ...testResources,
    sourceReview,
    modelResource,
    ...(extensions.some((resource) => resource.kind === 'material') ? [] : [materialResource()]),
    ...worldResources,
    ...cameraResources,
    ...domainResources,
    ...networkResources,
    ...roomResources,
    ...streamingResources,
    ui,
    localization,
    ...sessionResources,
    ...saveResources,
    slots,
    ...extensions,
  )
}
