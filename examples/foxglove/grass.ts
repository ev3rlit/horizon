import type { GLSLProgram } from '../../packages/scene/src/scene'

// Blade motion is local to this game. Everlight supplies all three inputs.
export const grass = {
  kind: 'surface',
  inputs: { atlas: 'sampler2D', wind: 'float', fox: 'vec2' },
  vertex: `
   vec2 world = position.xz+modelMatrix[3].xz;
   vec4 sampleField = texture2D(atlas,world/vec2(120.,100.)+0.5);
   vColor.rgb*=sampleField.rgb;
   transformed.y*=sampleField.a*sampleField.a;
   float blade = transformed.y;
   vec2 delta = world-fox;
   float sway = sin(world.x*1.65+world.y*0.66-wind*2.3)+0.55*sin(world.x*3.2-wind*4.3);
   transformed.x += blade*0.57*sway;
   float push = 1.0-smoothstep(0.16,0.93,length(delta));
   transformed.xz+=delta*push*blade*3.3;
   transformed.y*=1.0-0.82*push;
  `,
  normal: 'normal *= faceDirection;',
} as const satisfies GLSLProgram
