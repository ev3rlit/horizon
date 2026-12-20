/** Every scheduled wait has room for one further day in integer microseconds. */
export const lastSimulationTick = Number.MAX_SAFE_INTEGER - 86_400_000_000
export const ticks = (seconds: number) => Math.round(seconds * 1e6)
