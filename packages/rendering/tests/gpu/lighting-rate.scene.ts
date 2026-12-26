/** The sky of `lighting-sky`, captured again and again and blended. */
import { imageBasedLighting } from '../../src/features'
import type { RenderScene } from '../../src/host'
import base, { skyDocument } from './lighting-numbers.scene'

export default { ...base, document: skyDocument(imageBasedLighting({ rate: 20 })) } satisfies RenderScene
