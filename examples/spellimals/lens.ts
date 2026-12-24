import * as T from 'three'

// One HDR picture, one refraction map and one resolve. Only light far above
// white blooms, so a sunlit sheep stays a sheep. Depth of field is a soft
// band used while observing one animal; a battle is always in focus.
export function lens(renderer: T.WebGLRenderer) {
  const supported = renderer.extensions.has('EXT_color_buffer_float')
  const picture = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: 4,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const shift = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
  const overlay = new T.Scene(),
    eye = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const uniforms = {
    art: { value: picture.texture },
    shift: { value: shift.texture },
    size: { value: new T.Vector2(1, 1) },
    bloom: { value: 0.4 },
    warped: { value: 0 },
    blur: { value: 0 },
    focus: { value: 0.5 },
  }
  const resolve = new T.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      varying vec2 at;
      uniform sampler2D art, shift;
      uniform vec2 size;
      uniform float bloom, warped, blur, focus;
      // Four taps hide the blocks of a small mip level.
      vec3 smoothed(vec2 uv, float lod) {
        vec2 t = exp2(lod) / size * .5;
        return .25 * (textureLod(art, uv + t, lod).rgb + textureLod(art, uv - t, lod).rgb
          + textureLod(art, uv + vec2(t.x, -t.y), lod).rgb + textureLod(art, uv + vec2(-t.x, t.y), lod).rgb);
      }
      vec3 strong(float lod, float from) {
        vec3 c = smoothed(at, lod);
        float peak = max(c.r, max(c.g, c.b));
        return c * smoothstep(from, from + 1., peak) * min(1., 5. / max(.001, peak));
      }
      void main() {
        vec2 uv = at;
        vec3 light;
        if (warped > .5) {
          vec2 d = clamp(texture2D(shift, at).xy, -.7, .7) * vec2(size.y / size.x, 1.) * .015;
          light = vec3(textureLod(art, uv + d * 1.12, 0.).r, textureLod(art, uv + d, 0.).g, textureLod(art, uv + d * .88, 0.).b);
        } else light = textureLod(art, uv, 0.).rgb;
        if (blur > .001) {
          float away = smoothstep(.13, .56, abs(at.y - focus)) * blur;
          if (away > .01) {
            float lod = away * 2.6;
            vec2 r = exp2(lod) / size * .9;
            vec3 s = smoothed(uv, lod) * 2.;
            for (int i = 0; i < 6; i++) { float a = float(i) * 1.0472 + .3; s += textureLod(art, uv + r * vec2(cos(a), sin(a)), lod).rgb; }
            light = mix(light, s / 8., smoothstep(.0, .25, away));
          }
        }
        if (bloom > 0.) light += bloom * (strong(2., 1.35) * .34 + strong(3.6, .95) * .3 + strong(5., .8) * .26);
        vec2 p = 2. * at - 1.;
        light *= 1. - .13 * smoothstep(.5, 2., dot(p, p));
        gl_FragColor = vec4(max(light, vec3(0.)), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false,
    depthWrite: false,
  })
  overlay.add(new T.Mesh(new T.PlaneGeometry(2, 2), resolve))
  renderer.info.autoReset = false
  const clear = new T.Color()
  return {
    supported,
    /** Compile every effect up front, so the first laser never waits for its shader. */
    warm(scene: T.Scene, warp: T.Scene, camera: T.Camera) {
      if (supported) renderer.setRenderTarget(picture)
      renderer.compile(scene, camera)
      if (supported) renderer.setRenderTarget(shift)
      renderer.compile(warp, camera)
      renderer.setRenderTarget(null)
    },
    draw(scene: T.Scene, warp: T.Scene | undefined, camera: T.Camera, post: boolean, bloom: number, blur: number, focus: number) {
      renderer.info.reset()
      if (!post || !supported) {
        renderer.render(scene, camera)
        return
      }
      const { width, height } = renderer.domElement
      picture.setSize(width, height)
      renderer.setRenderTarget(picture)
      renderer.render(scene, camera)
      if (warp) {
        shift.setSize(Math.ceil(width / 2), Math.ceil(height / 2))
        renderer.getClearColor(clear)
        const alpha = renderer.getClearAlpha()
        renderer.setClearColor(0, 0)
        renderer.setRenderTarget(shift)
        renderer.render(warp, camera)
        renderer.setClearColor(clear, alpha)
      }
      uniforms.size.value.set(width, height)
      uniforms.bloom.value = bloom
      uniforms.warped.value = warp ? 1 : 0
      uniforms.blur.value = blur
      uniforms.focus.value = focus
      renderer.setRenderTarget(null)
      renderer.render(overlay, eye)
    },
  }
}
