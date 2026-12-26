import { f32, input, module, slot, vec3f } from '../../ir/build'
import { defineFeature } from '../../ir/feature'

const fields = {
  moisture: ['Moisture of the ground, 0 to 1.', undefined],
  wetness: ['Water on surfaces: up to 0.5 in the pores, up to 1 standing on them.', undefined],
  snow: ['Share of level ground under snow, 0 to 1.', undefined],
  temperature: ['Temperature of the air at a place.', 'degree Celsius'],
} as const

/** Declares the state of the environment as slots over world positions. Without a feature that
 * fills them they are even and take the inputs `environment.*` and `weather.wind` of the world. */
export const environmentSlots = defineFeature({
  id: 'environment.slots',
  category: 'environment',
  description: 'Wind, moisture, wetness, snow and temperature at any place, for whoever needs them.',
  parameters: {},
  build: () => [
    module('environment.inputs', {
      description: 'The even state that the world states.',
      uniforms: {
        ...Object.fromEntries(
          Object.keys(fields).map((name) => [
            `environment_${name}_input`,
            f32(input(`environment.${name}`)),
          ]),
        ),
        environment_wind_input: vec3f(input('weather.wind'), 'm/s'),
      },
      code: [
        ...Object.keys(fields).map(
          (name) => `fn environment_even_${name}() -> f32 { return u.environment_${name}_input; }\n`,
        ),
        'fn environment_even_wind() -> vec3f { return u.environment_wind_input; }\n',
      ].join(''),
    }),
    slot('environment.wind', {
      description: 'Velocity of the air at a place.',
      uses: ['environment.inputs'],
      signature: 'fn environment_wind(p: vec3f) -> vec3f',
      fallback: 'return environment_even_wind();',
      space: 'world',
      unit: 'm/s',
      fieldMeaning: {
        quantity: 'environment.wind',
        width: 3,
        space: 'world',
        unit: 'm/s',
        range: [-Number.MAX_VALUE, Number.MAX_VALUE],
      },
    }),
    ...Object.entries(fields).map(([name, [description, unit]]) =>
      slot(`environment.${name}`, {
        description,
        uses: ['environment.inputs'],
        signature: `fn environment_${name}(p: vec3f) -> f32`,
        fallback: `return environment_even_${name}();`,
        space: 'world',
        ...(unit && { unit }),
        fieldMeaning: {
          quantity: 'environment.' + name,
          width: 1,
          space: 'world' as const,
          unit: name === 'temperature' ? 'degC' : 'normalized',
          range: name === 'temperature' ? ([-273.15, Number.MAX_VALUE] as const) : ([0, 1] as const),
        },
      }),
    ),
  ],
})
