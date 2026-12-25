import { model, plane } from '../../packages/engine/src/modeling'
import { orthographic } from '../../packages/engine/src/projection'
import {
  camera,
  compileScene,
  geometry,
  material,
  mesh,
  scene,
  shader,
  timeUniform,
  uniform,
} from '../../packages/engine/src/scene'
import { webglScene, type GLSLProgram } from '../../packages/scene/src/scene'

// Browser-only smoke fixture. Read the framebuffer while it is still current.
export function shaderProbe(invalid = false) {
  const canvas = document.createElement('canvas')
  const probe: GLSLProgram = {
    kind: 'program',
    inputs: { mixTime: 'float', startTint: 'vec3' },
    vertex: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragment: invalid
      ? 'void main(){ gl_FragColor=unknownInput; }'
      : 'void main(){ gl_FragColor = vec4(mix(startTint,vec3(0.,1.,0.),mixTime),1.); }',
  }
  const plan = compileScene(
    scene(
      camera('eye', orthographic(2), { near: 0, far: 10, position: [0, 0, 2] }),
      shader('fade', 'probe', timeUniform('mixTime'), uniform('startTint', 1, 0, 0)),
      material('ink', { shading: 'custom', shader: 'fade' }),
      geometry('card', model(plane(2, 2))),
      mesh('panel', 'card', 'ink'),
    ),
  )
  const stage = webglScene(canvas, plan, 'eye', { shaders: new Map([['probe', probe]]) })
  try {
    stage.resize(8, 8)
    const gl = canvas.getContext('webgl2')!
    return [0, 1, 0].map((t) => {
      stage.draw(undefined, t)
      const bytes = new Uint8Array(4)
      gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return [...bytes]
    })
  } finally {
    stage.dispose()
  }
}
