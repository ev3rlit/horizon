import {
  buffer,
  debugView,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  texture,
  vec2f,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Most patches of a frame: 48 per level, and more in the first. */
const patches = 1024

/** Draws the surface of all water into textures of its own: a mesh around the camera whose points
 * lie still in the world, with twice the spacing at each level, and levels that slide into each
 * other (Losasso and Hoppe 2004, Strugar 2010). Other features light it. Fills `water.surface`.
 * Needs `waterSlots`, `terrainSlots` and `waterHost`. */
export const waterMesh = defineFeature({
  id: 'water.mesh',
  category: 'water',
  description: 'The moving surface of all bodies of water, up to the horizon.',
  parameters: {
    spacing: parameter.number(0.125, 'Distance of the points nearest to the camera.', {
      minimum: 0.01,
      maximum: 64,
      unit: 'm',
    }),
    quads: parameter.choice(
      32,
      [16, 32, 64],
      'Squares along the edge of a patch. Twice as many halve all triangles on screen.',
    ),
    range: parameter.number(4e4, 'Distance up to which there is water.', {
      minimum: 10,
      maximum: 1e6,
      unit: 'm',
    }),
    area: parameter.vector(
      [0, 0, 0, 0],
      'World x and z of two corners, m, outside of which nothing is drawn. Four zeros draw everywhere.',
    ),
    planetRadius: parameter.number(
      6.36e6,
      'Far water sinks below the horizon as on a sphere of this radius. 0 keeps it flat.',
      { minimum: 0, maximum: 1e9, unit: 'm' },
    ),
    period: parameter.number(
      1.6,
      'Time over which flowing water carries its waves before they fade into fresh ones.',
      { minimum: 0.1, maximum: 60, unit: 's' },
    ),
  },
  build: ({ spacing, quads, planetRadius, period }) => [
    buffer('water.grid', {
      description: 'Triangles of a patch.',
      struct: 'WaterIndex',
      fields: { vertex: 'u32' },
      count: quads * quads * 6,
      lifetime: lifetime.external(),
      usage: ['index'],
    }),
    buffer('water.patches', {
      description: 'Patches that the camera sees.',
      struct: 'WaterPatch',
      fields: {
        /** First point, in steps of the finest lattice from its point near the camera. */
        place: 'vec2i',
        level: 'u32',
      },
      count: patches,
      lifetime: lifetime.external(),
    }),
    buffer('water.draw', {
      description: 'One indirect record that draws them all.',
      struct: 'WaterDraw',
      fields: {
        indexCount: 'u32',
        instanceCount: 'u32',
        firstIndex: 'u32',
        baseVertex: 'u32',
        firstInstance: 'u32',
      },
      count: 1,
      lifetime: lifetime.external(),
      usage: ['indirect'],
    }),
    pass.host('water.patches', {
      description: 'Chooses the patches.',
      operation: 'water.patches',
      writes: [write('water.grid'), write('water.patches'), write('water.draw')],
    }),
    module('water.place', {
      description: 'What is known about the water at a place before its waves.',
      uses: ['water.level', 'water.agitation', 'water.flow', 'terrain.height'],
      code: wgsl`
        struct WaterPlace {
          /** Height of the still water relative to the camera, m. */
          level: f32,
          /** From there to the ground, m. Negative on land. */
          depth: f32,
          /** Share of the waves of the source. */
          strength: f32,
          /** m/s. */
          flow: vec2f,
        }
        fn water_height(q: vec2f) -> f32 {
          return water_level(q) - f32(view.cell.y) * 1024.0 - view.origin.y;
        }
        fn water_place(q: vec2f) -> WaterPlace {
          let level = water_height(q);
          return WaterPlace(level, level - terrain_height(q), water_agitation(q), water_flow(q));
        }
      `,
    }),
    module('water.current', {
      description:
        'Carries patterns with the water. Two copies take turns, so that neither is ever torn apart (Max and Becker 1995).',
      uniforms: { water_period: f32(period, 's') },
      code: wgsl`
        struct WaterPhase {
          /** Where the pattern of a place came from: add it to the place, m. */
          offset: vec2f,
          /** Shares that add up to 1. */
          weight: f32,
        }
        fn water_phase(flow: vec2f, which: i32) -> WaterPhase {
          let turns = view.time / u.water_period + 0.5 * f32(which);
          let part = fract(turns);
          // Every copy starts somewhere else, so that nothing comes back.
          let jump = fract(vec2f(0.7548777, 0.5698403) * (floor(turns) + 0.31 * f32(which)));
          return WaterPhase(jump * 512.0 - flow * ((part - 0.5) * u.water_period), 1.0 - abs(2.0 * part - 1.0));
        }
        fn water_flows(flow: vec2f) -> bool { return dot(flow, flow) > 1e-6; }
        /** Factor that keeps the height of patterns that have nothing in common. */
        fn water_unison(first: f32) -> f32 {
          return 1.0 / sqrt(first * first + (1.0 - first) * (1.0 - first));
        }
      `,
    }),
    module('water.motion', {
      description: 'Movement of the water at a place, with its current.',
      uses: ['water.place', 'water.current', 'waves.displacement'],
      code: wgsl`
        fn water_moved(q: vec2f, width: f32, place: WaterPlace) -> vec3f {
          if (place.strength <= 0.0) { return vec3f(0.0); }
          if (!water_flows(place.flow)) {
            return waves_displacement(q, width, place.strength, place.depth);
          }
          let a = water_phase(place.flow, 0);
          let b = water_phase(place.flow, 1);
          return (waves_displacement(q + a.offset, width, place.strength, place.depth) * a.weight
            + waves_displacement(q + b.offset, width, place.strength, place.depth) * b.weight)
            * water_unison(a.weight);
        }
      `,
    }),
    module('water.look', {
      description: 'Slope and foam of the water at a place.',
      uses: [
        'water.place',
        'water.current',
        'waves.detail',
        'waves.types',
        'water.aeration',
        'water.foamCover',
      ],
      code: wgsl`
        struct WaterLook {
          /** Rise along x and z, m/m. */
          slope: vec2f,
          /** Variance of what is too small to show, both axes together. */
          variance: f32,
          /** Share that is white. */
          foam: f32,
        }
        /** Turns slopes over the resting water into those of the water that has moved. */
        fn water_slope(wave: WaveDetail) -> vec2f {
          let a = 1.0 + wave.stretch.x;
          let b = 1.0 + wave.stretch.y;
          let c = wave.stretch.z;
          let g = wave.gradient;
          return vec2f(b * g.x - c * g.y, a * g.y - c * g.x) / max(a * b - c * c, 0.2);
        }
        fn water_look(q: vec2f, dx: vec2f, dy: vec2f, place: WaterPlace) -> WaterLook {
          let width = max(length(dx), length(dy));
          let white = water_aeration(q);
          if (!water_flows(place.flow)) {
            let wave = waves_detail(q, dx, dy, place.strength, place.depth);
            return WaterLook(water_slope(wave), wave.variance,
              water_foam_cover(q, 1.0 - (1.0 - wave.foam) * (1.0 - white), width));
          }
          var sum = WaterLook(vec2f(0.0), 0.0, 0.0);
          for (var i = 0; i < 2; i++) {
            let phase = water_phase(place.flow, i);
            let at = q + phase.offset;
            let wave = waves_detail(at, dx, dy, place.strength, place.depth);
            sum.slope += water_slope(wave) * phase.weight;
            sum.variance += wave.variance * phase.weight;
            sum.foam += phase.weight
              * water_foam_cover(at, 1.0 - (1.0 - wave.foam) * (1.0 - white), width);
          }
          sum.slope *= water_unison(water_phase(place.flow, 0).weight);
          return sum;
        }
      `,
    }),
    module('water.surfaceOfWaves', {
      description: 'Finds the surface over a place, with its waves.',
      fills: 'water.surface',
      uses: ['water.place', 'water.motion', 'water.look', 'water.coverage'],
      code: wgsl`
        fn water_surface(p: vec2f) -> vec4f {
          if (water_coverage(p) < 0.5) { return vec4f(-1e9, 0.0, 0.0, 0.0); }
          // The water that is here now rests somewhere else.
          var q = p;
          var moved = vec3f(0.0);
          var place = water_place(p);
          for (var i = 0; i < 4; i++) {
            moved = water_moved(q, 0.01, place);
            q = p - moved.xz;
          }
          place = water_place(q);
          moved = water_moved(q, 0.01, place);
          let look = water_look(q, vec2f(0.01, 0.0), vec2f(0.0, 0.01), place);
          let n = normalize(vec3f(-look.slope.x, 1.0, -look.slope.y));
          return vec4f(place.level + moved.y, n.x, n.z, look.foam);
        }
      `,
    }),
    module('water.shape', {
      description: 'Finds the points of the mesh.',
      uses: ['water.place', 'water.motion'],
      reads: [read('water.patches', { as: 'water_patches' })],
      uniforms: {
        water_base: vec2f(input('water.base'), 'm'),
        water_lift: f32(input('water.lift'), 'm'),
        water_step: f32(spacing, 'm'),
      },
      code: wgsl`
        struct WaterVertex {
          /** Relative to the camera, m. */
          position: vec3f,
          /** Where it rests. */
          q: vec2f,
          place: WaterPlace,
          /** Height over the still water, m. */
          lift: f32,
          /** How far it went towards the next level. */
          slide: f32,
        }
        fn water_point(v: vec2i) -> vec2f { return vec2f(v) * u.water_step + u.water_base; }
        fn water_vertex(tile: u32, index: u32) -> WaterVertex {
          let own = water_patches[tile];
          let grid = vec2i(i32(index % ${quads + 1}u), i32(index / ${quads + 1}u));
          let v = own.place + (grid << vec2u(own.level));
          var q = water_point(v);
          // Distances along the axes, like the borders of the levels.
          let away = max(max(abs(q.x), abs(q.y)), u.water_lift);
          let patch_ = u.water_step * ${quads}.0 * f32(1u << own.level);
          let slide = saturate((away / patch_ - 2.55) / 0.4);
          let even = v - ((grid & vec2i(1)) << vec2u(own.level));
          if (slide >= 1.0) { q = water_point(even); }
          else if (slide > 0.0) { q += (water_point(even) - q) * slide; }
          let place = water_place(q);
          // A wave needs a few points, or it changes with the level.
          let width = max(away / ${(1.5 * quads).toFixed(1)}, u.water_step);
          let moved = water_moved(q, width, place);
          var p = vec3f(q.x, place.level, q.y) + moved;
          ${planetRadius > 0 ? `p.y -= dot(q, q) * ${(0.5 / planetRadius).toExponential(6)};` : ''}
          return WaterVertex(p, q, place, moved.y, slide);
        }
      `,
    }),
    texture('water.depth', {
      description: 'Depth of the nearest surface of water that nothing opaque hides.',
      format: 'depth32float',
      lifetime: lifetime.frame(),
      meaning: 'reversed depth, 0 without water',
    }),
    texture('water.shape', {
      description: 'What a pixel shows of the surface of the water.',
      format: 'rgba16float',
      lifetime: lifetime.frame(),
      meaning: 'xy rise along x and z, z share under foam, w variance of the slopes too small to show',
    }),
    texture('water.lift', {
      description: 'Place of a pixel in its wave.',
      format: 'rg16float',
      meaning: 'x height over the still water, m; y depth of the still water, m, at most 1000',
    }),
    pass.raster('water.draw', {
      description: 'Draws the surface, seen from above or from below.',
      reads: [read('scene.depth', { as: 'scene' })],
      writes: [
        write('water.shape', { as: 'shape', clear: [0, 0, 0, 0] }),
        write('water.lift', { as: 'lift', clear: [0, 0, 0, 0] }),
      ],
      depth: { resource: 'water.depth', clear: 0 },
      cull: 'none',
      indices: 'water.grid',
      draw: { kind: 'indirect', args: 'water.draw', count: 1 },
      program: {
        uses: ['water.shape', 'water.place', 'water.look', 'water.coverage'],
        code: wgsl`
          struct Vertex {
            @invariant @builtin(position) position: vec4f,
            @location(0) at: vec3f,
            @location(1) q: vec2f,
            /** Depth, strength and flow of the place. */
            @location(2) place: vec4f,
            @location(3) lift: f32,
            /** Rise of the still water. */
            @location(4) rise: vec2f,
          }
          @vertex
          fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Vertex {
            let v = water_vertex(i, index);
            let step = 0.5;
            let rise = vec2f(water_height(v.q + vec2f(step, 0.0)), water_height(v.q + vec2f(0.0, step)));
            return Vertex(view.viewProjection * vec4f(v.position, 1.0), v.position, v.q,
              vec4f(v.place.depth, v.place.strength, v.place.flow), v.lift,
              clamp((rise - v.place.level) / step, vec2f(-1.0), vec2f(1.0)));
          }
          /** Way on level water from one pixel to the next. */
          fn across(p: vec3f, away: vec3f) -> vec2f {
            // Water that is seen from its edge would stretch the step without end.
            let facing = max(abs(p.y), 0.004 * length(p)) * select(-1.0, 1.0, p.y > 0.0);
            return (away - p * (away.y / facing)).xz;
          }
          @fragment
          fn fragment(in: Vertex) -> Out {
            if (textureLoad(scene, vec2i(in.position.xy), 0) > in.position.z) { discard; }
            if (water_coverage(in.q) < 0.5) { discard; }
            let pixel = dot(in.at, view.forward) * view.pixelAngle;
            let side = vec3f(view.view[0].x, view.view[1].x, view.view[2].x);
            let up = vec3f(view.view[0].y, view.view[1].y, view.view[2].y);
            let place = WaterPlace(0.0, in.place.x, in.place.y, in.place.zw);
            let look = water_look(in.q, across(in.at, side * pixel), across(in.at, up * -pixel), place);
            return Out(vec4f(clamp(look.slope + in.rise, vec2f(-8.0), vec2f(8.0)), look.foam, look.variance),
              vec4f(in.lift, clamp(in.place.x, -1000.0, 1000.0), 0.0, 0.0));
          }
        `,
      },
    }),
    texture('water.levels', {
      description: 'Levels of detail of the water in display colours.',
      format: 'rgba8unorm',
    }),
    pass.raster('water.levels', {
      description: 'Colours the levels of detail.',
      writes: [write('water.levels', { as: 'shown' })],
      depth: { resource: 'water.depth', write: false, compare: 'equal' },
      cull: 'none',
      indices: 'water.grid',
      draw: { kind: 'indirect', args: 'water.draw', count: 1 },
      program: {
        uses: ['water.shape'],
        code: wgsl`
          struct Vertex {
            @invariant @builtin(position) position: vec4f,
            @location(0) grid: vec2f,
            @location(1) slide: f32,
            @location(2) @interpolate(flat) level: u32,
          }
          @vertex
          fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Vertex {
            let v = water_vertex(i, index);
            let level = water_patches[i].level;
            return Vertex(view.viewProjection * vec4f(v.position, 1.0),
              (v.q - u.water_base) / (u.water_step * f32(1u << level)), v.slide, level);
          }
          @fragment
          fn fragment(in: Vertex) -> Out {
            let hue = fract(f32(in.level) * 0.381966) * 6.2831853;
            let color = 0.45 + 0.35 * cos(vec3f(hue, hue - 2.0944, hue + 2.0944));
            let edge = min(fract(in.grid), 1.0 - fract(in.grid)) / max(fwidth(in.grid), vec2f(1e-6));
            return Out(vec4f(color * (0.7 + 0.6 * in.slide) * mix(0.5, 1.0, saturate(min(edge.x, edge.y))), 1.0));
          }
        `,
      },
    }),
    debugView('water.levels', {
      description: 'Levels of detail of the water, brighter while they change, with their squares.',
      resource: 'water.levels',
      show: 'value.rgb',
    }),
    debugView('water.slopes', {
      description: 'Slope along x (red) and z (green); blue is foam.',
      resource: 'water.shape',
      show: 'vec3f(value.xy + 0.5, value.z)',
    }),
    debugView('water.roughness', {
      description: 'Deviation of the slopes that are too small to show. White is 0.3.',
      resource: 'water.shape',
      show: 'vec3f(sqrt(max(value.w, 0.0)) / 0.3)',
    }),
  ],
})
