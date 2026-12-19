import { readFileSync } from 'node:fs'
import { declarationReader, declarationWriter } from 'everlight-engine/authoring'
import { compileDomain } from 'everlight-engine/domains'
import { behavior, compileBehavior, perform, selector } from 'everlight-engine/ai'

const read = (file) => declarationReader((input) => input).yaml(readFileSync(file, 'utf8'))
const depot = compileDomain(read('depot.domain.yaml'))
const home = read('home.navigate.yaml')
const flight = behavior('Drone', selector(home, perform('land')))
const output = declarationWriter('json')(compileBehavior(flight, depot).ir)
if (!output.ok) throw new Error(output.error.code)
process.stdout.write(output.value)
