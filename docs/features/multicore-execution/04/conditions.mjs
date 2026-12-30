// 04 only. Conditions that are not thresholds still retain every matched pair.
export const order = ['AB', 'BA', 'AB', 'BA', 'AB']
export function conditions(family, platform) {
  const cases = []
  function add(kind, n, workers, details = {}) {
    const id = [kind, n, workers, ...Object.values(details)].join('-')
    const meter = family === 'meter'
    cases.push({ id, kind, n, workers, ...details, warm: meter ? 50 : 20, count: meter ? 500 : 100 })
  }
  switch (family) {
    case 'meter':
      for (const n of [8192, 1025, 32])
        for (const adds of [1, 8, 32]) {
          add('batch', n, 0, { adds })
          add('stock', n, 0, { adds })
        }
      add('stock', 8192, 0, { adds: 0 })
      for (const exclude of ['record', 'target', 'dependency', 'effects', 'division'])
        add('fallback', 1025, 0, { adds: 1, exclude })
      break
    case 'world':
      for (const n of [100, 10, 1]) {
        for (const workers of n === 1 ? [1] : [4, 2, 1]) add('resident', n, workers)
        add('sync', n, 0)
      }
      add('skew', 100, 4)
      add('worldProfile', 100, 4)
      for (const reason of ['unmeasured', 'build', 'observation', 'unsupported'])
        add('worldAuto', 10, 4, { reason })
      break
    case 'screen':
      if (platform === 'web') add('screen', 100, 4)
      break
    case 'execution':
      for (const [mode, sizes, widths] of [
        ['sessions', [32, 8], [4, 2, 1]],
        ['prepare', [64, 32, 16, 4], [2, 1]],
      ]) {
        for (const n of sizes) {
          for (const w of widths) add(mode, n, w)
          add('prior', n, 0, { mode })
          add('auto', n, widths[0], { mode })
        }
      }
      if (platform === 'web') add('executionProfile', 32, 4)
      break
    case 'joint':
      for (const n of [16, 32]) add('joint', n, 4)
      break
    default:
      throw Error(family)
  }
  return cases
}
