import { DeviceFault } from './fault'

/** What every device keeps about a resource it gave out. */
export class Handle {
  alive = true
  constructor(
    readonly owner: object,
    readonly id: number,
    readonly label: string,
  ) {}
}

/** Turns a public handle into the one the device made. Rejects handles of other devices and
 * handles that were released. */
export function ownHandle<T extends Handle>(
  owner: object,
  handle: object,
  type: new (...input: never[]) => T,
): T {
  if (!(handle instanceof type) || handle.owner !== owner)
    throw new DeviceFault('foreignHandle', [], 'The resource belongs to another device')
  if (!handle.alive) throw new DeviceFault('released', [handle.label], 'The resource was released')
  return handle
}
