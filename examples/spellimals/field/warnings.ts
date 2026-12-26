import * as T from 'three'
import type { Hazard } from '../encounters/types'
import { scale } from '../herd'

// Telegraph geometry comes straight from the active reservation. Its UVs
// carry the progress stripe, so it also freezes when combat is paused.
export function warnings(group: T.Group) {
  const slots: T.Mesh<T.PlaneGeometry, T.ShaderMaterial>[] = []
  function reserve() {
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        length: { value: 1 },
        ring: { value: false },
        echo: { value: false },
        single: { value: false },
        progress: { value: 0 },
      },
      vertexShader: `
       varying vec2 coord;
       void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
     `,
      fragmentShader: `
       varying vec2 coord;
       uniform bool ring,echo,single;
       uniform float length,progress;
       void main(){
         vec2 p=(coord-.5)*2.;
         float d=ring?sqrt(dot(p,p)):abs(p.y);
         if(d>1.)discard;
         // A directed attack marks one target with a reticle. Only an
         // area attack paints a solid danger zone.
         if(single && (d<.4 || min(abs(p.x),abs(p.y))>.125))discard;
         float u=ring?atan(p.y,p.x)/6.28318+.5:coord.x;
         vec3 base=echo?vec3(.15,1.,1.2):vec3(1.4,.105,.024);
         vec3 edge=echo?vec3(.82,1.8,2.):vec3(2.,1.15,.36);
         float hatch=step(.58,fract(u*length+(echo?0.:p.y*.27)));
         if(echo && hatch<.5) discard;
         float border=single?1.:smoothstep(.79,.88,d);
         float pulse=1.-smoothstep(.0,.021,abs(progress-u));
         float fill=.18+.21*hatch+.1*progress;
         gl_FragColor=vec4(mix(base,edge,max(border,pulse)),mix(fill,.94,max(border,pulse)));
         #include <tonemapping_fragment>
         #include <colorspace_fragment>
       }`,
    })
    const slot = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material)
    slot.renderOrder = 20
    slots.push(slot)
    group.add(slot)
    return slot
  }
  return (active: Hazard[], frame: number) => {
    for (const slot of slots) slot.visible = false
    for (const [i, warning] of active.entries()) {
      const slot = slots[i] ?? reserve()
      slot.visible = true
      const { shape, at, release, kind } = warning,
        u = slot.material.uniforms
      u.progress.value = (frame - at) / (release - at || 1)
      u.echo.value = kind === 'echo'
      u.single.value = shape.kind === 'point'
      u.ring.value = shape.kind !== 'line'
      if (shape.kind === 'line') {
        const dx = shape.to.x - shape.from.x,
          dz = shape.to.z - shape.from.z
        const length = Math.hypot(dx, dz) * scale
        slot.position.set((shape.from.x + dx / 2) * scale, 0.105, (shape.from.z + dz / 2) * scale)
        slot.rotation.y = -Math.atan2(dz, dx)
        slot.scale.set(length, 1, shape.width * 2 * scale)
        u.length.value = length * 1.65
      } else {
        const width = shape.kind === 'ring' ? shape.radius * scale * 2 : 1.15
        slot.position.set(shape.center.x * scale, 0.11, shape.center.z * scale)
        slot.rotation.y = 0
        slot.scale.set(width, 1, width)
        u.length.value = 12
      }
    }
  }
}
