import type { Module } from '../../ir/types'
import { fieldModule, pointModule, readingModule } from './shaders/field'
import { mappingModule } from './shaders/mapping'
import { matterModule } from './shaders/matter'
import { latticeMath, noiseModule } from './shaders/noise'

/** Shader code behind the operators. A program links only what its material calls. */
export const libraryModules: readonly Module[] = [
  fieldModule,
  pointModule,
  readingModule,
  latticeMath,
  noiseModule,
  mappingModule,
  matterModule,
]
