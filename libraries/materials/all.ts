import type { Surface } from '@everlight/rendering/material'
import { concrete } from './concrete'
import { gravel } from './gravel'
import { metal } from './metal'
import { moss } from './moss'
import { rock } from './rock'
import { sand } from './sand'

/** The materials of this folder by name, for the scenes that show all of them. */
export const made: Readonly<Record<string, Surface>> = {
  rock: rock(),
  moss: moss(),
  sand: sand(),
  gravel: gravel(),
  metal: metal(),
  concrete: concrete(),
}
export const names = Object.keys(made)
