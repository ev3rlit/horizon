// Keep the product's native clock and message path on both runtimes.
export const now = performance.now.bind(performance)
export const observe = (adapter) => adapter
export function instrument(_Thread, inspect) {
  let created = 0,
    ended = 0,
    high = 0
  const events = []
  function enter(worker) {
    const ordinal = ++created
    events.push([ordinal, 'spawn', now()])
    worker.once('exit', () => {
      ended++
      events.push([ordinal, 'exit', now()])
    })
  }
  process.on('worker', enter)
  return {
    snapshot() {
      const balance = inspect()
      high = Math.max(high, balance.bytes)
      return { ...balance, live: created - ended }
    },
    events,
    marks: () => [],
    start() {},
    end: () => ({ packets: [] }),
    finish() {
      process.off('worker', enter)
      if (created !== ended) throw Error('exit count ' + ended + '/' + created)
      return { created, ended, high, events }
    },
  }
}
