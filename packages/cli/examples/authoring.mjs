// Each document is produced by a command. Callers decide whether its operands
// live in memory or in temporary files passed to the installed executable.
export function declarations(run) {
  const pipe = (argv, value) => run(argv, { '-': value })
  const initial = (component, value) => pipe(['create', 'values', component, '--stdin'], value)
  const extend = (id, base, ...parts) =>
    run(['compose', 'entity', id, '--stdin', '--with', 'parts.json'], {
      '-': base,
      'parts.json': parts,
    })
  const template = async (id, ...parts) => extend(id, await run(['create', 'entity', id]), ...parts)
  return { pipe, initial, extend, template }
}

export function commandService({ createRegistry, execute }, { parseArgv }) {
  const registry = createRegistry()
  return async (argv, files = {}) => {
    async function read(name) {
      if (!Object.hasOwn(files, name)) throw Error('Missing operand ' + name)
      return JSON.stringify(files[name])
    }
    const { command } = parseArgv(argv, registry, 'example')
    const response = await execute(
      command,
      {
        project: '.',
        permissions: Object.keys(files).length ? ['read', 'filesystem'] : ['read'],
        read,
        stdin: () => read('-'),
      },
      registry,
    )
    if (!response.ok) throw Error(argv.join(' ') + ' ' + JSON.stringify(response.error))
    return response.value
  }
}

// Resolve both public package entry points only when the installed file runs.
export async function printExample(author) {
  const run = commandService(await import('@everlight/cli'), await import('@everlight/cli/cli'))
  process.stdout.write(JSON.stringify(await author(run), null, 2) + '\n')
}
