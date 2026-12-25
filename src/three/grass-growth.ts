import * as T from 'three/webgpu'
import { Fn, instanceIndex, storage } from 'three/tsl'
import type { Frame } from '../../packages/engine/src/time'
import type { grassMaterial } from './grass-material'

export type RootKernel = NonNullable<ReturnType<typeof grassMaterial>['kernel']>

// One invocation per root. The depth pass, reflected camera and every
// vertex of a tuft use the same results. No readback or CPU copy.
// A new geometry owns new buffers, including during a staged Studio edit.
export function rootTable(
  kernel: RootKernel,
  shape: T.BufferGeometry,
  roots: T.StorageInstancedBufferAttribute,
  herbs: boolean,
) {
  const count = roots.count
  const source = storage(roots, 'vec4', count).toReadOnly()
  function output(name: string) {
    const buffer = new T.StorageInstancedBufferAttribute(count, 4)
    shape.setAttribute(name, buffer)
    return storage(buffer, 'vec4', count)
  }
  const stand = output('stemStand')
  const herb = herbs ? output('stemHerb') : undefined
  const program = Fn(() => {
    const r = source.element(instanceIndex)
    const result = kernel.growth(r.xyz, r.w)
    stand.element(instanceIndex).assign(result.grass)
    if (herb) herb.element(instanceIndex).assign(result.herb)
  })()
    .compute(count)
    .setName('Alpine root growth')
  let previousSize = -1,
    version = -1,
    cover = NaN,
    line = NaN,
    wet = NaN,
    depth = NaN
  return {
    update(frame: Frame, size: number) {
      if (!size) return
      if (
        size === previousSize &&
        roots.version === version &&
        cover === frame.cover &&
        line === frame.snowLine &&
        wet === frame.wetness &&
        depth === frame.turfDepth
      )
        return
      previousSize = program.count = size
      kernel.gpu.compute(program)
      version = roots.version
      cover = frame.cover
      line = frame.snowLine
      wet = frame.wetness
      depth = frame.turfDepth
    },
    dispose() {
      program.dispose()
    },
  }
}
