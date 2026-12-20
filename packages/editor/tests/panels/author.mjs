import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scenario, save, shortcut } from '../project/electron.mjs'
import { quit, saved } from '../project/steps.mjs'
import { forest, control, manifestName } from '../project/fixture.mjs'
import { stats } from '../launch.mjs'
import { shot } from '../actions.mjs'
import { example, emptyProject, openProject, createGame, observeGame } from './steps.mjs'
await scenario('author', async ({ start, tmp, dir, profile }) => {
  for (const path of [forest, control]) {
    const fmt = path === forest ? 'yaml' : 'json'
    const f = await emptyProject(tmp, 'Project ' + fmt, path)
    const output = join(dir, fmt)
    await mkdir(output)
    const sibling = path === forest ? control : forest
    const original = await f.read(sibling)
    const manifest = await f.read(manifestName)
    await start(
      async (ctx) => {
        const { page } = ctx
        await openProject(ctx, f)
        const { revision } = await createGame(page, output)
        await page.keyboard.press(shortcut + 's')
        await saved(page, revision)
        await shot(page, output, 'saved')
        const { owner, field, trigger } = example
        const { world: actual, ...proof } = await observeGame(ctx, f.path(path), {
          owner,
          field,
          trigger,
        })
        const { simulation, ...rest } = actual
        assert.deepEqual(rest, f.world)
        assert.equal(simulation.game.entities.length, 1)
        assert.deepEqual(simulation.game.entities[0].components, [
          { kind: 'component', id: field, initial: 100 },
        ])
        assert.deepEqual(await f.read(sibling), original)
        assert.deepEqual(await f.read(manifestName), manifest)
        await writeFile(join(output, 'saved.world.' + fmt), await f.read(path))
        await save(output, 'proof', {
          ...proof,
          unrelatedWorldUnchanged: true,
          siblingAndManifestIdentical: true,
          workspaceUnchanged: true,
          metrics: await stats(page),
        })
        console.log('PASS isolated engine', proof)
        await quit(ctx)
      },
      profile + '-' + fmt,
    )
  }
})
