// Keep the host, editor and HTML metadata on the same set of built-in exhibits.
export const liveModels = ['talus', 'ember', 'castella'] as const
export type LiveModel = (typeof liveModels)[number]

export function liveModelId(value: string | undefined): LiveModel {
  return liveModels.find((id) => id === value) ?? 'talus'
}
