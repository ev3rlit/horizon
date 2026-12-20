import { ref } from './core.js'

// Already validated by the command or engine's signalKeySchema. A field
// path is part of the reference, never part of the component identifier.
export function fieldRef(key: string) {
  const [entity, component, ...path] = key.split('.')
  return ref(entity, component, ...path)
}
