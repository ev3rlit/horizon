// Prepare a self-contained photographic view finder from actual terrain
// renders. Only the extended version needs the two sets of sequence pilots.
import { parseArgs } from 'node:util'
import { prepare } from './finder/prepare.mjs'
import { build } from './finder/build.mjs'

const { values } = parseArgs({ options: { extended: { type: 'boolean' } } })
await build(await prepare(Boolean(values.extended)))
