import { skyLighting as sky } from '@everlight/rendering/features'

export * from '@everlight/rendering/features'
export const skyLighting = () => sky({ litBounds: true, cacheWeatherGradients: true })
