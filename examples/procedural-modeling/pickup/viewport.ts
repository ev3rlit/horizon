import { studioFor, type Exhibit } from '../studio'
import { stage } from './studio'

export { connect, type Api, type Connection, type Size } from '../studio'
export const studioView = studioFor<Exhibit>(stage)
