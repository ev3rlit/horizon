import { accessories } from './fittings'
import { assemble } from './assembly'
import { chassis } from './structure'
import { panels } from './body'
import { cabinParts } from './cab'
import type { Values } from './parameters'

export const sections = [...chassis, ...panels, ...cabinParts, ...accessories]
export const truck = (initial?: Values) => assemble(sections, initial)
