/** Rendering features that come with the engine. They are made of the same public parts
 * as any other feature, so each can be extended, replaced or left out.
 * @module
 */
export { frame, gbufferWrites } from './frame'
export { opaqueHit, opaqueLimit, boundedHit, type HitPass } from './frame/hit'
export { checkFrame } from './frame/check'
export { present } from './present'
export { bilinearResolve } from './resolve'
export { simpleToneMap } from './tonemap'
export { frameDebug } from './debug'
export { glassParameters, layeredGlass, type GlassParameters } from './glass'
export {
  defineMaterial,
  materialSets,
  shadingModel,
  standardMaterial,
  surfaces,
  type MaterialOptions,
  type MaterialSet,
} from './material'
export {
  autoExposure,
  bloom,
  colorGrading,
  colorLut,
  colorLutHost,
  parseCubeLut,
  toneCurve,
  toneMapping,
  type CubeLut,
} from './post'
export { environmentSlots } from './common/environment'
export {
  ambientOcclusion,
  skyLighting,
  skyLightingSchema,
  type SkyOptions,
  brdf,
  clusteredLights,
  deferredLighting,
  imageBasedLighting,
  lightingSlots,
  probeHost,
  reflectionProbes,
  skyBackground,
  surfaceShading,
} from './lighting'
export { cascadedShadows, contactShadows, localShadows, shadowHost, shadowMask } from './shadow'
export {
  cullInstances,
  geometry,
  simplifyIndices,
  withLevels,
  type CullingOptions,
  type InstanceList,
} from './geometry'
export { atmosphere, skyComposite, skySlots } from './atmosphere'
export { inspectCloudShadow, type CloudShadowSample } from './cloud'
export { cloudDome, cloudHost, cloudLayer, cloudShadows, cloudView } from './cloud'
export { groundFog, mediumMarch } from './fog'
export * from './field'
export * from './terrain'
export * from './scatter'
export * from './ground-masks'
export * from './water'
export * from './temporal'
export { depthOfField, filmGrain, lensEffects, motionBlur } from './post'
export { accumulateOverTime } from './common/accumulate'
export { temporalModules, temporalSlots } from './common/temporal'

export { characterGeometry } from './geometry/character'
export { surfaceObservation } from './geometry/observation'
export {
  far,
  farFrame,
  farGroup,
  farCoverage,
  farSampling,
  farAppearance,
  farVoxel,
  farImpostor,
  farClipmap,
  farCalls,
  farOptions,
} from '../far/declarations'
export type { Roles as FarRoles, FarPlan, Linked as FarLinkedPlan } from '../far/types'
export { farTemporalResolve } from '../far/surface/time'
export * as farSurface from '../far/surface'
export { farOcclusion } from '../far/session/occlusion'

export { sampledGeometry, densityVolume } from '../representation/device'
