// A read-only identity, never a runtime handle that could issue a command.
type Identity = Readonly<{ id: string; generation: number }>

export const address = (world: Identity) => world.id + '@' + world.generation

// A recycled name must not move a viewport to the new generation. The source
// supplies its own namespace (e.g. a session and slot in a recorded run).
export function forWorld<Row>(pinned: string, identify: (row: Row) => Identity) {
  return (row: Row) => address(identify(row)) === pinned
}
