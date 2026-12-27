import { assemble } from './assembly'
import { chassis } from './structure'
import { panels } from './body'
import { cabinParts } from './cab'
import type { Values } from './parameters'

export const sections = [...chassis, ...panels, ...cabinParts]
export const truck = (initial?: Values) => assemble(sections, initial)
