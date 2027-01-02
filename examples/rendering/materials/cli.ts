import { listCatalog, openCatalogEntry, catalogVariants } from '../../../libraries/materials/catalog/index.js'
import { functions } from '../../../libraries/materials/recipes.js'
import { randomUUID } from 'node:crypto'
import { runCli } from '../../../packages/cli/src/cli.js'
import { createRegistry } from '../../../packages/cli/src/index.js'
import { materialResource } from '../../../packages/cli/src/material.js'
import { localEnvironment } from '../../../packages/cli/src/node.js'
import { materialAuthoring, materialTool } from './tool.js'

// This host opts into one explicit library. The source file is data only.
const registry = createRegistry(
  materialResource(materialTool, functions, materialAuthoring, {
    list: listCatalog,
    open: openCatalogEntry,
    variants: catalogVariants,
  }),
)
const result = await runCli(process.argv.slice(2), registry, randomUUID(), ({ command }) =>
  localEnvironment(command.context.project),
)
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
process.exitCode = result.code
