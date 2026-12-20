/** Every scheduled wait has room for one further day in integer microseconds. */
export const maxDurationSeconds = 86_400
export const lastSimulationTick = Number.MAX_SAFE_INTEGER - maxDurationSeconds * 1e6
export const isDuration = (value: number) => value >= 0 && value <= maxDurationSeconds
export const ticks = (seconds: number) => Math.round(seconds * 1e6)
