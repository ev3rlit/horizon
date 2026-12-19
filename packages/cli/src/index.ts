import { discovery } from './discovery.js'
import { declarations } from './declarations.js'
import { entity } from './program.js'
import { worldResources } from './world.js'
import { Registry, type Resource } from './registry.js'

export * from './protocol.js'
export * from './registry.js'
export { execute } from './service.js'

export function createRegistry(...extensions: Resource[]) {
  return new Registry(...discovery, entity, ...declarations, ...worldResources, ...extensions)
}
