import type { Demo } from '../spec'
import { bridge } from './upland'
import { cargo } from './carrier'
import { patrol, shop, recovery } from './district'

export const life: Demo[] = [bridge, cargo, patrol, shop, recovery]
