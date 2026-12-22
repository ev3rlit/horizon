import { checkPaths, tale, type Order, type Turn } from './tale'

export type Selection = { order: Order; turn: Turn }

export function bookmark(data: string) {
  const raw = JSON.parse(data)
  if (!raw?.book) throw Error('Empty book')
  const game = tale(raw.book)
  try {
    const { phase, offers } = game.state
    if (phase !== 'turn' && phase !== 'cleared') throw Error('Finished journey')
    checkPaths(game)
    const choice = raw.choice === undefined ? -1 : raw.choice
    if (!Number.isInteger(choice) || choice < -1 || choice >= offers.length) throw Error('Unknown path')
    let pending: Selection | undefined
    if (raw.peek !== undefined) {
      const order = raw.peek
      const turn = order && game.preview(order)
      if (!turn) throw Error('Unavailable move')
      pending = { order, turn }
    }
    return { game, pending, choice }
  } catch (error) {
    game.run.dispose()
    throw error
  }
}
