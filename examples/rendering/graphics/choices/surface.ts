import { temporalResolve as resolve } from '@everlight/rendering/features'

export * from '@everlight/rendering/features'
export const temporalResolve = () => resolve({ rejectDivergentHistory: true })
