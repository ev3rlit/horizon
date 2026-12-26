/** The furnace of `lighting-numbers` with other terms in the BRDF. */
import { brdf, surfaceShading } from '../../src/features'
import type { RenderScene } from '../../src/host'
import { extend } from '../../src/index'
import base, { evenDocument } from './lighting-numbers.scene'

const shading = extend(surfaceShading(), brdf.distribution.beckmann(), brdf.diffuse.burley())
export default { ...base, document: evenDocument(shading) } satisfies RenderScene
