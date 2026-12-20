import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createProtocolConnection } from 'vscode-languageserver/node'

export async function exerciseLanguageServer(command, args, cwd = process.cwd(), plugins, schemas) {
  const server = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  const closing = once(server, 'close')
  let stderr = ''
  server.stderr.on('data', (buffer) => {
    stderr += buffer.toString()
  })
  const session = createProtocolConnection(server.stdout, server.stdin)
  const deadline = setTimeout(() => server.kill(), 15000)
  server.once('close', () => session.dispose())
  const messages = []
  let notify
  session.onNotification('textDocument/publishDiagnostics', (report) => {
    messages.push(report)
    notify?.(report)
  })
  session.listen()
  const next = async (method, params) => {
    for (const update of params.contentChanges ?? []) assert.equal(typeof update.text, 'string', method)
    const received = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error('No diagnostics after ' + method + ' ' + stderr)),
        8000,
      )
      notify = (report) => {
        clearTimeout(timer)
        notify = undefined
        resolve(report)
      }
    })
    await session.sendNotification(method, params)
    return received
  }
  const uri = 'file:///unopened/빙하.json'
  const yaml = 'untitled:애버라이트.yaml'
  const column = (character) => ({ line: 0, character })
  const range = (a, b) => ({ start: column(a), end: column(b) })
  const row = (line, character) => ({ line, character })
  const replace = (text, needle, replacement) => {
    const i = text.indexOf(needle)
    assert.ok(i >= 0)
    return { range: range(i, i + needle.length), text: replacement }
  }
  const open = (uri, languageId, text) =>
    next('textDocument/didOpen', { textDocument: { uri, languageId, text, version: 1 } })
  const change = (uri, version, ...contentChanges) =>
    next('textDocument/didChange', { textDocument: { uri, version }, contentChanges })
  const complete = (uri, position) =>
    session.sendRequest('textDocument/completion', { textDocument: { uri }, position })
  const definitions = (uri, position) =>
    session.sendRequest('textDocument/definition', { textDocument: { uri }, position })
  const close = (uri) => next('textDocument/didClose', { textDocument: { uri } })
  try {
    const ready = session.sendRequest('initialize', {
      ...((plugins || schemas) && { initializationOptions: { plugins, schemas } }),
      processId: null,
      rootUri: null,
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        textDocument: { publishDiagnostics: { versionSupport: true, relatedInformation: true } },
      },
    })
    if (schemas?.id === 'Unavailable') {
      await assert.rejects(ready, (e) => {
        assert.equal(e.code, -32602)
        assert.equal(e.data.retry, false)
        assert.equal(e.data.issue.code, 'schemas.binding')
        assert.deepEqual(e.data.issue.path, ['parts', 0, 'key'])
        return true
      })
      return
    }
    if (plugins?.requires[0].id === 'simulation.missing') {
      await assert.rejects(ready, (e) => {
        assert.equal(e.code, -32602)
        assert.equal(e.data.retry, false)
        assert.equal(e.data.issue.code, 'plugin.missing')
        assert.deepEqual(e.data.issue.path, ['requires', 0])
        return true
      })
      return
    }
    const initial = await ready
    assert.equal(initial.capabilities.positionEncoding, 'utf-16')
    assert.equal(initial.capabilities.textDocumentSync.change, 2)
    assert.equal(initial.capabilities.textDocumentSync.openClose, true)
    assert.ok(initial.capabilities.completionProvider)
    assert.equal(initial.capabilities.definitionProvider, true)
    await session.sendNotification('initialized', {})
    if (schemas) {
      const sheet = 'file:///work/악보.arrangement.json'
      const blank = await open(sheet, 'json', '{}')
      assert.ok(blank.diagnostics.length > 0)
      const offered = await complete(sheet, column(1))
      const keys = offered.items.map((item) => item.label).sort()
      assert.deepEqual(keys, ['id', 'kind', 'parts', 'version'])
      const track = JSON.stringify({
        kind: 'music',
        id: 'Deck',
        version: 1,
        parts: [{ kind: 'stem', id: 'wind' }],
      })
      assert.deepEqual((await change(sheet, 2, { text: track })).diagnostics, [])
      const broken = JSON.stringify({
        ...JSON.parse(track),
        parts: [
          { kind: 'stem', id: 'wind' },
          { kind: 'stem', id: 'water' },
          { kind: 'onOutput', id: 'river', fade: { kind: 'crossfade', duration: 2, target: 'wa' } },
        ],
      })
      const failure = await change(sheet, 3, { text: broken })
      const near = broken.lastIndexOf('"wa"')
      assert.equal(failure.diagnostics[0].code, 'music.target')
      assert.deepEqual(failure.diagnostics[0].range, range(near, near + 4))
      const repair = await complete(sheet, column(near + 3))
      assert.deepEqual(
        repair.items.map((item) => item.label),
        ['water'],
      )
      const edit = repair.items[0].textEdit
      assert.deepEqual(
        (await change(sheet, 4, { range: edit.range, text: edit.newText })).diagnostics,
        [],
      )
      const water = broken.indexOf('"water"')
      assert.deepEqual(await definitions(sheet, column(near + 2)), [
        { uri: sheet, range: range(water, water + 7) },
      ])
      const vfx = 'untitled:glow.yaml'
      const partial =
        'kind: vfx\nversion: 1\nid: Metal\nparts:\n  - kind: particles\n    id: marks\n    '
      await open(vfx, 'yaml', partial)
      const choices = await complete(vfx, row(6, 4))
      assert.deepEqual(choices.items.map((x) => x.label).sort(), [
        'after',
        'appearance',
        'delays',
        'motion',
      ])
      const effects = [
        'kind: vfx',
        'version: 1',
        'id: Metal',
        'parts:',
        '  - {kind: particles, id: fire}',
        '  - {kind: particles, id: flash}',
        '  - {kind: removeLayer, id: fire}',
        '  - kind: particles',
        '    id: trail',
        '    after:',
        '      - f',
      ].join('\n')
      await change(vfx, 2, { text: effects })
      const after = await complete(vfx, row(10, 9))
      assert.deepEqual(
        after.items.map((item) => item.label),
        ['flash'],
      )
      const amended = after.items[0].textEdit
      await change(vfx, 3, { range: amended.range, text: amended.newText })
      const at = effects.split('\n')[5].indexOf('flash')
      assert.deepEqual(await definitions(vfx, row(10, 9)), [
        { uri: vfx, range: { start: row(5, at), end: row(5, at + 5) } },
      ])
      const invalid = 'untitled:bad.schemaSet.json'
      const catalog = JSON.stringify({
        kind: 'schemaSet',
        version: 1,
        id: 'Missing',
        parts: [{ kind: 'useSchema', id: 'M', key: 'unknown', tags: [] }],
      })
      const failed = await open(invalid, 'json', catalog)
      assert.equal(failed.diagnostics[0].code, 'schemas.binding')
      assert.deepEqual(
        failed.diagnostics[0].range,
        range(catalog.indexOf('"unknown"'), catalog.indexOf('"unknown"') + 9),
      )
      for (const url of [sheet, vfx, invalid]) assert.deepEqual((await close(url)).diagnostics, [])
      await session.sendRequest('shutdown')
      await session.sendNotification('exit')
      const [code] = await closing
      assert.equal(code, 0, stderr)
      assert.equal(stderr, '')
      return { suggested: keys }
    }
    if (plugins?.requires[0].id === 'gameplay.abilities') {
      const project = [
        '# 🎯 actor',
        'version: 1',
        'compose:',
        '  - use: combatant',
        '    options: {id: Tower, health: 6}',
        '  - use: combatant',
        '    options: {id: Ranger, health: 6, energy: 7}',
        '  - use: strike',
        '    options: {id: shoot, actor: Lost, cost: 3, damage: 7, cooldown: 1ns}',
      ]
      const cast = project[8]
      const duration = cast.indexOf('1ns')
      const broken = await open(yaml, 'yaml', project.join('\r\n'))
      const cause = broken.diagnostics.find((d) => d.code === 'ability.duration')
      assert.ok(cause, JSON.stringify(broken))
      assert.deepEqual(cause.range, { start: row(8, duration), end: row(8, duration + 3) })
      const fixed = await change(yaml, 2, { range: cause.range, text: '250ms' })
      const actor = cast.indexOf('Lost')
      const location = { start: row(8, actor), end: row(8, actor + 4) }
      assert.equal(fixed.diagnostics[0].code, 'composition.invalid', JSON.stringify(fixed))
      assert.deepEqual(fixed.diagnostics[0].range, location)
      const choices = await complete(yaml, location.start)
      const suggested = choices.items.map((x) => x.label)
      assert.deepEqual(suggested, ['Ranger'])
      const edit = choices.items[0].textEdit
      assert.deepEqual(edit.range, location)
      assert.deepEqual(
        (await change(yaml, 3, { range: edit.range, text: edit.newText })).diagnostics,
        [],
      )
      const origin = project[6].indexOf('Ranger')
      assert.deepEqual(await definitions(yaml, row(8, actor + 2)), [
        { uri: yaml, range: { start: row(6, origin), end: row(6, origin + 6) } },
      ])
      assert.deepEqual((await close(yaml)).diagnostics, [])
      await session.sendRequest('shutdown')
      await session.sendNotification('exit')
      const [code] = await closing
      assert.equal(code, 0, stderr)
      assert.equal(stderr, '')
      return { suggested }
    }
    if (plugins) {
      const declaration = 'version: 1\ncompose:\n  - use: gr\n    options: {id: Pear, trees: 2}\n'
      const diagnostic = await open(yaml, 'yaml', declaration)
      assert.equal(diagnostic.diagnostics[0].code, 'schema.invalid')
      const choices = await complete(yaml, row(2, 11))
      assert.deepEqual(
        choices.items.map((x) => x.label),
        ['grove'],
      )
      const edit = choices.items[0].textEdit
      assert.deepEqual(
        (await change(yaml, 2, { range: edit.range, text: edit.newText })).diagnostics,
        [],
      )
      const hidden = await change(yaml, 3, { text: declaration.replace('gr', 'harvest') })
      assert.equal(hidden.diagnostics[0].code, 'schema.invalid')
      assert.deepEqual((await complete(yaml, row(2, 11))).items, [])
      const packages = JSON.stringify({
        ...plugins,
        requires: [{ id: 'simulation.broken', version: 1 }],
      })
      const absent = await open(uri, 'json', packages)
      assert.equal(absent.diagnostics[0].code, 'plugin.missing')
      const available = await complete(uri, column(packages.indexOf('simulation.') + 11))
      assert.deepEqual(
        available.items.map((x) => x.label),
        ['simulation.forest'],
      )
      await session.sendRequest('shutdown')
      await session.sendNotification('exit')
      const [code] = await closing
      assert.equal(code, 0, stderr)
      assert.equal(stderr, '')
      return { suggested: choices.items.map((x) => x.label) }
    }
    const text = JSON.stringify({
      version: 1,
      compose: [{ use: 'traveller', options: { id: '빙하🧊', heat: 102, pace: 4 } }],
    })
    const first = await open(uri, 'json', text)
    assert.equal(first.uri, uri)
    assert.equal(first.version, 1)
    assert.deepEqual(
      first.diagnostics.map((d) => d.code),
      ['schema.invalid', 'schema.invalid'],
    )
    assert.deepEqual(
      first.diagnostics.map((d) => text.slice(d.range.start.character, d.range.end.character)),
      ['"빙하🧊"', '102'],
    )
    assert.deepEqual(first.diagnostics[1].data.source, ['compose', 0, 'options', 'heat'])
    const fixed = await change(
      uri,
      2,
      replace(text, '102', '77'),
      replace(text, '"빙하🧊"', '"Glacier"'),
    )
    assert.deepEqual(fixed.diagnostics, [])
    assert.equal(fixed.version, 2)
    const body = 'version: 1\r\ncompose:\r\n  - use: tra\r\n    options: {id: A, heat: 80, pace: 3}\r\n'
    const incomplete = await open(yaml, 'yaml', body)
    assert.ok(incomplete.diagnostics.length > 0)
    const choices = await complete(yaml, row(2, 12))
    const item = choices.items.find((x) => x.label === 'traveller')
    assert.equal(item.textEdit.newText, 'traveller')
    assert.deepEqual(item.textEdit.range, { start: row(2, 9), end: row(2, 12) })
    assert.match(item.documentation, /cold/)
    const valid = await change(yaml, 2, { range: item.textEdit.range, text: item.textEdit.newText })
    assert.deepEqual(valid.diagnostics, [])
    const options = '    options: {id: A, heat: 80, pace: 3, sh: 1}'
    const typo = await change(yaml, 3, {
      text: body.replace('tra', 'traveller').split('    options:')[0] + options,
    })
    assert.ok(typo.diagnostics.length)
    const key = (await complete(yaml, row(3, options.indexOf('sh:') + 2))).items.find(
      (x) => x.label === 'shelterSeconds',
    )
    assert.equal(key.textEdit.newText, 'shelterSeconds')
    assert.deepEqual(
      (await change(yaml, 4, { range: key.textEdit.range, text: key.textEdit.newText })).diagnostics,
      [],
    )
    // A delayed update must not roll back version 4 or publish stale errors.
    await session.sendNotification('textDocument/didChange', {
      textDocument: { uri: yaml, version: 3 },
      contentChanges: [{ text: 'broken' }],
    })
    const after = await complete(yaml, row(2, 12))
    assert.ok(after.items.some((x) => x.label === 'traveller'))
    const bad = await change(uri, 3, { text: '{"version":1,"version":2}' })
    assert.equal(bad.uri, uri)
    assert.deepEqual(bad.diagnostics[0].range, range(13, 22))
    const many = JSON.stringify({
      version: 1,
      systems: [],
      entities: Array.from({ length: 3 }, (_, i) => ({
        kind: 'entity',
        id: 'Group' + i,
        components: Array.from({ length: 81 }, (_, j) => i * 81 + j),
        rules: [],
      })),
    })
    const diagnostics = (await change(uri, 4, { text: many })).diagnostics
    assert.equal(diagnostics.length, 200)
    assert.equal(diagnostics[0].data.total, 243)
    assert.equal(diagnostics[0].data.omitted, 43)
    assert.match(diagnostics[0].message, /43건 생략/)
    assert.equal(diagnostics[1].data.omitted, undefined)
    const last = diagnostics.at(-1).range
    assert.equal(many.slice(last.start.character, last.end.character), '199')
    const trial = JSON.stringify({
      kind: 'trials',
      version: 1,
      game: {
        version: 1,
        entities: [
          {
            kind: 'entity',
            id: 'Camp',
            components: [{ kind: 'component', id: 'wood', initial: 7 }],
            rules: [],
          },
        ],
        systems: [],
      },
      signals: [{ kind: 'ref', entity: 'Camp', component: 'wo' }],
      runs: [{ kind: 'trial', id: 'early', recording: { through: 2 } }],
    })
    const signal = (await change(uri, 5, { text: trial })).diagnostics
    assert.equal(signal[0].code, 'trial.signal')
    assert.deepEqual(signal[0].data.source, ['signals', 0])
    const completions = await complete(uri, column(trial.lastIndexOf('"wo"') + 3))
    assert.deepEqual(
      completions.items.map((x) => x.label),
      ['wood'],
    )
    const { range: target, newText } = completions.items[0].textEdit
    assert.deepEqual((await change(uri, 6, { range: target, text: newText })).diagnostics, [])
    const start = trial.indexOf('"wood"')
    assert.deepEqual(await definitions(uri, column(target.start.character + 2)), [
      { uri, range: range(start, start + 6) },
    ])
    const chunks = JSON.stringify({
      kind: 'streaming',
      version: 1,
      id: 'Islands',
      grid: { kind: 'grid', size: 8, radius: 1 },
      chunks: ['north', 'west'].map((id) => ({
        kind: 'chunk',
        id,
        x: 0,
        z: 1,
        source: { kind: 'asset', id },
      })),
    })
    const occupied = (await change(uri, 7, { text: chunks })).diagnostics[0]
    assert.equal(occupied.code, 'stream.occupied')
    assert.deepEqual(occupied.data.source, ['chunks', 1])
    assert.equal(
      JSON.parse(chunks.slice(occupied.range.start.character, occupied.range.end.character)).id,
      'west',
    )
    assert.deepEqual((await change(uri, 8, replace(chunks, '"x":0', '"x":1'))).diagnostics, [])
    const refsUri = 'file:///work/참조.game.json'
    const sites = JSON.parse(many)
    for (const owner of sites.entities) {
      owner.components = owner.components.map((number) => ({
        kind: 'derive',
        id: 'x' + number,
        value: { kind: 'ref', component: 'absent' + number },
      }))
    }
    const reportText = JSON.stringify(sites)
    const reports = (await open(refsUri, 'json', reportText)).diagnostics
    assert.equal(reports.length, 200)
    assert.deepEqual([reports[0].data.total, reports[0].data.omitted], [243, 43])
    assert.equal(reports[0].code, 'composition.invalid')
    assert.equal(reports[0].data.reference.access, 'read')
    assert.equal(reports[1].data.parent, undefined)
    const sample = reports.at(-1)
    assert.equal(sample.data.reference.examples[0].subject, 'Group2.absent199')
    assert.equal(
      reportText.slice(sample.range.start.character, sample.range.end.character),
      '"absent199"',
    )
    for (const owner of sites.entities)
      owner.components.forEach((item) => {
        item.value = 1
      })
    assert.deepEqual((await change(refsUri, 2, { text: JSON.stringify(sites) })).diagnostics, [])
    await close(refsUri)
    const fieldUri = 'file:///work/encounter.game.json'
    const nested = JSON.stringify({
      version: 1,
      types: { Health: { type: 'struct', fields: { current: { type: 'number', default: 120 } } } },
      templates: { Character: { components: ['Health'] } },
      entities: [{ kind: 'entity', id: 'Rowan', bases: ['Character'], components: [], rules: [] }],
      systems: [],
      queries: [
        {
          kind: 'query',
          id: 'Living',
          requires: ['Health'],
          where: {
            kind: 'above',
            left: { kind: 'ref', component: 'Health', path: ['current'] },
            right: 0,
          },
        },
      ],
    })
    const declared = nested.indexOf('"current"'),
      used = nested.lastIndexOf('"current"')
    assert.deepEqual((await open(fieldUri, 'json', nested)).diagnostics, [])
    assert.deepEqual(await definitions(fieldUri, column(used + 2)), [
      { uri: fieldUri, range: range(declared, declared + 9) },
    ])
    const fieldTypo = await change(fieldUri, 2, { range: range(used, used + 9), text: '"curent"' })
    assert.deepEqual(fieldTypo.diagnostics[0].range, range(used, used + 8))
    assert.equal(fieldTypo.diagnostics[0].data.reference.examples[0].subject, 'Rowan.Health.curent')
    await close(fieldUri)
    const deniedUri = 'file:///work/거부.game.json'
    const deniedText = JSON.stringify({
      version: 1,
      entities: [
        {
          kind: 'entity',
          id: 'Shop',
          components: [],
          rules: [
            {
              kind: 'when',
              trigger: { kind: 'event', name: 'order' },
              effects: [
                {
                  kind: 'recover',
                  effects: [{ kind: 'reject', code: 'shop.low', details: [{ id: 'stock', value: 2 }] }],
                  handlers: [
                    {
                      code: 'shop.low',
                      effects: [{ kind: 'emit', name: 'held', value: { kind: 'reported', id: 'st' } }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      systems: [],
    })
    const seen = await open(deniedUri, 'json', deniedText)
    assert.deepEqual(seen.diagnostics, [])
    const names = await complete(deniedUri, column(deniedText.lastIndexOf('"st"') + 3))
    assert.deepEqual(
      names.items.map((i) => i.label),
      ['stock'],
    )
    const editName = names.items[0].textEdit
    const filled = deniedText.replace('"st"', '"stock"')
    assert.deepEqual(
      (await change(deniedUri, 2, { range: editName.range, text: editName.newText })).diagnostics,
      [],
    )
    for (const literal of ['"stock"', '"shop.low"']) {
      const p = filled.indexOf(literal)
      assert.deepEqual(await definitions(deniedUri, column(filled.lastIndexOf(literal) + 2)), [
        { uri: deniedUri, range: range(p, p + literal.length) },
      ])
    }
    await close(deniedUri)
    const priceUri = 'file:///work/견적.game.json'
    const offer = JSON.parse(deniedText)
    const held = offer.entities[0].rules[0].effects[0]
    held.effects = [{ kind: 'withValue', id: 'quantity', value: 2, effects: held.effects }]
    const quote = { kind: 'local', id: 'quo' }
    const inner = {
      kind: 'withValue',
      id: 'quote',
      value: { kind: 'local', id: 'quote' },
      effects: [{ kind: 'emit', name: 'unit', value: quote }, held],
    }
    offer.entities[0].rules[0].effects = [{ kind: 'withValue', id: 'quote', value: 9, effects: [inner] }]
    const draftQuote = JSON.stringify(offer)
    const beforeQuote = await open(priceUri, 'json', draftQuote)
    assert.deepEqual(
      beforeQuote.diagnostics.map((x) => x.code),
      ['binding.scope'],
    )
    const loc = draftQuote.indexOf('"quo"')
    assert.deepEqual(beforeQuote.diagnostics[0].range, range(loc, loc + 5))
    const suggestions = await complete(priceUri, column(loc + 4))
    assert.deepEqual(
      suggestions.items.map((x) => x.label),
      ['quote'],
    )
    const fix = suggestions.items[0].textEdit
    assert.deepEqual(fix.range, range(loc, loc + 5))
    assert.equal(fix.newText, '"quote"')
    const repaired = draftQuote.replace('"quo"', '"quote"')
    assert.deepEqual(
      (await change(priceUri, 2, { range: fix.range, text: fix.newText })).diagnostics,
      [],
    )
    const [outerRate, innerRate, initializerUse, bodyUse] = [...repaired.matchAll(/"quote"/g)].map(
      (x) => x.index,
    )
    for (const [usage, definition] of [
      [initializerUse, outerRate],
      [bodyUse, innerRate],
    ])
      assert.deepEqual(await definitions(priceUri, column(usage + 2)), [
        { uri: priceUri, range: range(definition, definition + 7) },
      ])
    const projected = await complete(priceUri, column(repaired.indexOf('"st"') + 3))
    assert.deepEqual(
      projected.items.map((x) => x.label),
      ['stock'],
    )
    await close(priceUri)
    // Only the current buffer has this definition. It is never read from disk.
    const warehouse = [
      '# 실시간 창고 📦',
      'version: 1',
      'entities:',
      '  - kind: entity',
      '    id: Dock',
      '    components: []',
      '    rules:',
      '      - kind: when',
      '        trigger:',
      '          kind: event',
      '          name: load',
      '          fields: [{kind: field, id: quantity, input: {kind: integer, min: 1, max: 8}}]',
      '        effects:',
      '          - {kind: emit, name: loaded, value: {kind: payload, field: qua}}',
      'systems: []',
    ]
    const tab = 'untitled:warehouse.yaml'
    const missing = await open(tab, 'yaml', warehouse.join('\r\n'))
    assert.equal(missing.diagnostics[0].code, 'input.unknownField')
    const word = warehouse[13].indexOf('qua')
    const proposed = (await complete(tab, row(13, word + 3))).items
    assert.deepEqual(
      proposed.map((x) => x.label),
      ['quantity'],
    )
    assert.equal(proposed[0].detail, 'integer ≥ 1 ≤ 8')
    const edit = proposed[0].textEdit
    assert.deepEqual((await change(tab, 2, { range: edit.range, text: edit.newText })).diagnostics, [])
    const index = warehouse[11].indexOf('quantity')
    assert.deepEqual(await definitions(tab, row(13, word + 2)), [
      { uri: tab, range: { start: row(11, index), end: row(11, index + 8) } },
    ])
    assert.equal(await definitions(tab, row(0, 3)), null)
    await close(tab)
    assert.equal(await definitions(tab, row(13, word + 1)), null)
    const measure = 'untitled:cruise.measure.yaml'
    const duration = 'right: {kind: quantity, unit: kg, value: 5}'
    const speed = ['kind: per', 'left: {kind: quantity, unit: m, value: 100}', duration].join('\n')
    const dimension = (await open(measure, 'yaml', speed)).diagnostics[0]
    assert.equal(dimension.code, 'unit.operation')
    assert.deepEqual(dimension.data.source, ['right'])
    const kg = duration.indexOf('kg')
    const units = (await complete(measure, row(2, kg))).items
    const seconds = units.find((item) => item.label === 's')
    assert.ok(seconds)
    const proposal = seconds.textEdit
    assert.deepEqual(
      (await change(measure, 2, { range: proposal.range, text: proposal.newText })).diagnostics,
      [],
    )
    await close(measure)
    const lift = 'untitled:lift.track.json'
    const pose = (at, y, ease) => ({
      kind: 'keyframe',
      at,
      value: { kind: 'quantity', unit: 'm', value: y },
      ease: { kind: ease },
    })
    const ride = JSON.stringify({
      kind: 'track',
      version: 1,
      unit: 'm',
      mode: 'pingPong',
      keys: [pose(0, 0, 'smoothStep'), pose(0, 4, 'linear')],
    })
    const [sameTick] = (await open(lift, 'json', ride)).diagnostics
    assert.equal(sameTick.code, 'animation.order')
    assert.deepEqual(sameTick.data.source, ['keys', 1, 'at'])
    const easingAt = ride.indexOf('smoothStep')
    const curves = (await complete(lift, column(easingAt))).items
    const filteredCurves = (await complete(lift, column(easingAt + 1))).items
    assert.deepEqual(
      filteredCurves.map((v) => v.label),
      ['smoothStep'],
    )
    assert.deepEqual(curves.map((v) => v.label).sort(), ['hold', 'linear', 'smoothStep'])
    assert.deepEqual((await change(lift, 2, { range: sameTick.range, text: '1' })).diagnostics, [])
    await close(lift)
    const stage = 'untitled:stage.clip.json'
    const collection = JSON.stringify({
      kind: 'clip',
      version: 1,
      channels: [{ kind: 'channel', id: 'height', track: JSON.parse(ride) }],
    })
    const [badKey] = (await open(stage, 'json', collection)).diagnostics
    assert.equal(badKey.code, 'animation.order')
    assert.deepEqual(badKey.data.source, ['channels', 0, 'track', 'keys', 1, 'at'])
    const modes = (await complete(stage, column(collection.indexOf('pingPong')))).items
    assert.deepEqual(modes.map((x) => x.label).sort(), ['loop', 'once', 'pingPong'])
    assert.deepEqual((await change(stage, 2, { range: badKey.range, text: '1' })).diagnostics, [])
    await close(stage)
    const gait = 'untitled:gait.blendTree.json'
    const loop = JSON.parse(collection)
    loop.channels[0].track.keys[1].at = 1
    const speedPoint = (value) => ({ kind: 'quantity', unit: 'm/s', value })
    const stop = (value) => ({ kind: 'blendAt', at: speedPoint(value), clip: loop })
    const motion = JSON.stringify({
      kind: 'blendTree',
      version: 1,
      unit: 'm/s',
      stops: [stop(0), stop(0)],
    })
    const [sameSpeed] = (await open(gait, 'json', motion)).diagnostics
    assert.equal(sameSpeed.code, 'animation.stopOrder')
    assert.deepEqual(sameSpeed.data.source, ['stops', 1, 'at'])
    const link = motion.lastIndexOf('"height"')
    const origin = motion.indexOf('"height"')
    assert.deepEqual(await definitions(gait, column(link + 2)), [
      { uri: gait, range: range(origin, origin + 8) },
    ])
    const offered = (await complete(gait, column(link + 3))).items
    assert.deepEqual(
      offered.map((row) => row.label),
      ['height'],
    )
    assert.deepEqual(
      (await change(gait, 2, { range: sameSpeed.range, text: JSON.stringify(speedPoint(3)) }))
        .diagnostics,
      [],
    )
    await close(gait)
    const rigUri = 'untitled:walk.rig.json'
    const ankle = {
      kind: 'joint',
      id: 'Ankle',
      parent: 'Wrong',
      steps: [{ kind: 'slide', axis: 'y', value: { kind: 'drive', id: 'height', unit: 'm' } }],
    }
    const skeleton = {
      kind: 'skeleton',
      version: 1,
      space: { id: 'Field', unit: 'm' },
      joints: [
        ankle,
        { kind: 'joint', id: 'Toe', parent: 'Ankle', steps: [] },
        { kind: 'joint', id: 'Hip', parent: null, steps: [] },
      ],
    }
    const walk = JSON.stringify({
      kind: 'rig',
      version: 1,
      skeleton,
      motion: { ...JSON.parse(motion), stops: [stop(0), stop(3)] },
    })
    const [unknownJoint] = (await open(rigUri, 'json', walk)).diagnostics
    assert.equal(unknownJoint.code, 'animation.parent')
    assert.deepEqual(unknownJoint.data.source, ['skeleton', 'joints', 0, 'parent'])
    const parents = (await complete(rigUri, column(walk.indexOf('Wrong')))).items
    assert.deepEqual(
      parents.map((x) => x.label),
      ['Hip'],
    )
    const editParent = parents[0].textEdit
    assert.deepEqual(
      (await change(rigUri, 2, { range: editParent.range, text: editParent.newText })).diagnostics,
      [],
    )
    const corrected = walk.replace('"Wrong"', '"Hip"')
    const hipAt = corrected.lastIndexOf('"Hip"')
    assert.deepEqual(await definitions(rigUri, column(corrected.indexOf('Hip') + 1)), [
      { uri: rigUri, range: range(hipAt, hipAt + 5) },
    ])
    const destinations = [...corrected.matchAll(/"height"/g)].map((hit) => hit.index)
    assert.equal(destinations.length, 3)
    assert.deepEqual(
      await definitions(rigUri, column(destinations[0] + 2)),
      destinations.slice(1).map((start) => ({ uri: rigUri, range: range(start, start + 8) })),
    )
    const linkedWalk = JSON.parse(corrected)
    linkedWalk.skeleton.joints.push({ kind: 'joint', id: 'Landing', parent: null, steps: [] })
    linkedWalk.constraints = [
      {
        kind: 'reach',
        chain: { kind: 'twoBone', root: 'Hip', hinge: 'Ankle', tip: 'Toe', pole: 'z' },
        target: 'Toe',
        outside: 'reject',
      },
    ]
    const cyclic = JSON.stringify(linkedWalk)
    const [cycle] = (await change(rigUri, 3, { text: cyclic })).diagnostics
    assert.equal(cycle.code, 'animation.constraintCycle')
    assert.deepEqual(cycle.data.source, ['constraints', 0, 'target'])
    const alternatives = (await complete(rigUri, column(cyclic.lastIndexOf('Toe')))).items
    assert.deepEqual(
      alternatives.map((x) => x.label),
      ['Landing'],
    )
    const correction = alternatives[0].textEdit
    assert.deepEqual(
      (await change(rigUri, 4, { range: correction.range, text: correction.newText })).diagnostics,
      [],
    )
    const solved = cyclic.replace('"target":"Toe"', '"target":"Landing"')
    const landing = solved.indexOf('"Landing"')
    assert.deepEqual(await definitions(rigUri, column(solved.lastIndexOf('Landing') + 1)), [
      { uri: rigUri, range: range(landing, landing + 9) },
    ])
    const climbing = JSON.parse(solved)
    climbing.constraints[0].projection = {
      kind: 'projectOn',
      surface: {
        kind: 'surface',
        version: 1,
        radius: { kind: 'quantity', unit: 'm', value: 0.1 },
        field: {
          kind: 'scalarField',
          version: 1,
          unit: 'm',
          filter: 'linear',
          edge: 'reject',
          values: [0, 1, 0, 1],
          lattice: {
            space: skeleton.space,
            x: { min: -1, max: 1, count: 2 },
            z: { min: -1, max: 1, count: 2 },
          },
        },
      },
      clearance: { kind: 'drive', id: 'unknown', unit: 'm' },
      alignment: { kind: 'alignToNormal', axis: 'y' },
    }
    const planted = JSON.stringify(climbing)
    const [badLift] = (await change(rigUri, 5, { text: planted })).diagnostics
    assert.equal(badLift.code, 'animation.missingInput')
    assert.deepEqual(badLift.data.source, ['constraints', 0, 'projection', 'clearance', 'id'])
    const lifts = (await complete(rigUri, column(planted.lastIndexOf('unknown')))).items
    assert.deepEqual(
      lifts.map((x) => x.label),
      ['height'],
    )
    const accepted = lifts[0].textEdit
    assert.deepEqual(
      (await change(rigUri, 6, { range: accepted.range, text: accepted.newText })).diagnostics,
      [],
    )
    const supportedDoc = planted.replace('"unknown"', '"height"')
    const stopsAt = [...supportedDoc.matchAll(/"height"/g)].slice(1, 3).map((hit) => hit.index)
    assert.deepEqual(
      await definitions(rigUri, column(supportedDoc.lastIndexOf('height') + 1)),
      stopsAt.map((start) => ({ uri: rigUri, range: range(start, start + 8) })),
    )
    await close(rigUri)
    const changedDoc = 'untitled:changed.game.json'
    const watchText = JSON.stringify({
      version: 1,
      entities: [
        {
          kind: 'entity',
          id: 'Room',
          components: [{ kind: 'component', id: 'level', initial: 1 }],
          rules: [
            {
              kind: 'when',
              trigger: {
                kind: 'changed',
                source: { kind: 'ref', component: 'level' },
                direction: 'increase',
              },
              effects: [{ kind: 'emit', name: 'signal', value: { kind: 'payload', field: 'broken' } }],
            },
          ],
        },
      ],
      systems: [],
    })
    const [wrongField] = (await open(changedDoc, 'json', watchText)).diagnostics
    assert.equal(wrongField.code, 'input.unknownField')
    const edits = (await complete(changedDoc, column(watchText.indexOf('broken')))).items
    assert.deepEqual(
      edits.map((x) => x.label),
      ['before', 'after'],
    )
    const filtered = (await complete(changedDoc, column(watchText.indexOf('broken') + 1))).items
    assert.deepEqual(
      filtered.map((x) => x.label),
      ['before'],
    )
    assert.deepEqual(
      (await change(changedDoc, 2, { range: wrongField.range, text: '"after"' })).diagnostics,
      [],
    )
    const watched = watchText.lastIndexOf('"level"')
    assert.deepEqual(
      (await definitions(changedDoc, column(watchText.indexOf('broken') + 1))).map((x) => x.range),
      [range(watched, watched + 7)],
    )
    await close(changedDoc)
    const playback = 'untitled:lift.playhead.json'
    const playText = JSON.stringify({
      kind: 'playhead',
      version: 1,
      id: 'Lift',
      controls: [
        {
          kind: 'seek',
          trigger: {
            kind: 'event',
            name: 'scrub',
            fields: [{ kind: 'field', id: 'targetTime', input: { kind: 'number', min: 0, max: 60 } }],
          },
          seconds: { kind: 'payload', field: 'badTarget' },
        },
      ],
    })
    const [badSeek] = (await open(playback, 'json', playText)).diagnostics
    assert.equal(badSeek.code, 'input.unknownField')
    assert.deepEqual(badSeek.data.source, ['controls', 0, 'seconds', 'field'])
    const seekStart = playText.indexOf('"badTarget"')
    assert.deepEqual(badSeek.range, range(seekStart, seekStart + 11))
    const seekChoices = (await complete(playback, column(seekStart + 1))).items
    assert.deepEqual(
      seekChoices.map((x) => x.label),
      ['targetTime'],
    )
    assert.deepEqual(
      (await change(playback, 2, { range: badSeek.range, text: '"targetTime"' })).diagnostics,
      [],
    )
    const targetTimeAt = playText.indexOf('"targetTime"')
    assert.deepEqual(await definitions(playback, column(seekStart + 2)), [
      { uri: playback, range: range(targetTimeAt, targetTimeAt + 12) },
    ])
    await close(playback)
    const lifted = 'untitled:stage.compose.json'
    const liftCall = JSON.stringify({
      version: 1,
      compose: [
        {
          use: 'playhead',
          options: { id: 'Lift', controls: JSON.parse(playText).controls },
        },
      ],
    })
    const [badPosition] = (await open(lifted, 'json', liftCall)).diagnostics
    assert.equal(badPosition.code, 'input.unknownField')
    assert.deepEqual(badPosition.data.source, [
      'compose',
      0,
      'options',
      'controls',
      0,
      'seconds',
      'field',
    ])
    const typoAt = liftCall.indexOf('"badTarget"')
    assert.deepEqual(badPosition.range, range(typoAt, typoAt + 11))
    assert.deepEqual(
      (await complete(lifted, column(typoAt + 1))).items.map((x) => x.label),
      ['targetTime'],
    )
    assert.deepEqual(
      (await change(lifted, 2, { range: badPosition.range, text: '"targetTime"' })).diagnostics,
      [],
    )
    const liftedAt = liftCall.indexOf('"targetTime"')
    assert.deepEqual(await definitions(lifted, column(typoAt + 2)), [
      { uri: lifted, range: range(liftedAt, liftedAt + 12) },
    ])
    await close(lifted)
    const spatial = 'untitled:ridge.field.json'
    const ridge = { id: 'Ridge', unit: 'm' }
    const weather = {
      kind: 'scalarField',
      version: 1,
      lattice: { space: ridge, x: { min: -10, max: 10, count: 3 }, z: { min: 0, max: 4, count: 2 } },
      filter: 'mon',
      edge: 'reject',
      unit: 'degC',
      values: [-10, -5, 0, -2, 3, 8],
    }
    const mapDoc = JSON.stringify(weather)
    const badFilter = (await open(spatial, 'json', mapDoc)).diagnostics[0]
    assert.deepEqual(badFilter.data.source, ['filter'])
    const interpolation = (await complete(spatial, column(mapDoc.indexOf('"mon"') + 4))).items.find(
      (choice) => choice.label === 'monotone',
    )
    assert.ok(interpolation)
    assert.deepEqual(
      (
        await change(spatial, 2, {
          range: interpolation.textEdit.range,
          text: interpolation.textEdit.newText,
        })
      ).diagnostics,
      [],
    )
    await close(spatial)
    const rampUri = 'untitled:ramp.surface.json'
    const rampText = JSON.stringify({
      kind: 'surface',
      version: 1,
      field: { ...weather, filter: 'linear', unit: 'm' },
      radius: { kind: 'quantity', unit: 'm', value: 0 },
    })
    const [flat] = (await open(rampUri, 'json', rampText)).diagnostics
    assert.equal(flat.code, 'field.radius')
    assert.deepEqual(flat.data.source, ['radius', 'value'])
    assert.deepEqual(
      (await change(rampUri, 2, replace(rampText, '"value":0', '"value":0.1'))).diagnostics,
      [],
    )
    await close(rampUri)
    const reading = 'untitled:station.measure.json'
    const position = JSON.stringify({
      kind: 'sample',
      field: { ...weather, filter: 'linear' },
      at: { space: ridge, x: 12, z: 2 },
    })
    const beyond = (await open(reading, 'json', position)).diagnostics[0]
    assert.equal(beyond.code, 'field.outside')
    assert.deepEqual(beyond.data.source, ['at', 'x'])
    assert.deepEqual((await change(reading, 2, replace(position, '"x":12', '"x":5'))).diagnostics, [])
    await close(reading)
    const wireUri = 'untitled:gravity.signals.json'
    const tick = { kind: 'cadence', id: 'physics', trigger: { kind: 'frequency', count: 60, window: 1 } }
    const microphone = 'untitled:music.meter.yaml'
    const recording = [
      'kind: meter',
      'version: 1',
      'id: Music',
      'clock: { kind: cadence, id: audio, trigger: {kind: frequency, count: 2, window: 1} }',
      'analysis: { kind: pe }',
    ]
    const badMode = (await open(microphone, 'yaml', recording.join('\n'))).diagnostics[0]
    assert.equal(badMode.code, 'schema.invalid')
    assert.deepEqual(badMode.data.source, ['analysis', 'kind'])
    const mode = (await complete(microphone, row(4, recording[4].indexOf('pe') + 2))).items.find(
      (i) => i.label === 'peak',
    )
    assert.ok(mode)
    assert.deepEqual(
      (await change(microphone, 2, { range: mode.textEdit.range, text: mode.textEdit.newText }))
        .diagnostics,
      [],
    )
    await close(microphone)
    const falling = 'untitled:stone.motion.json'
    const amount = (unit, value) => ({ kind: 'quantity', unit, value })
    const fallingDocument = JSON.stringify({
      kind: 'verticalBody',
      version: 1,
      clock: tick,
      id: 'Stone',
      height: amount('m', 100),
      velocity: amount('m/s', 0),
      gravity: { kind: 'per', left: amount('N', 12), right: amount('kg', 0) },
      accepts: { unit: 'm/s2', min: 0, max: 20 },
    })
    const zeroMass = (await open(falling, 'json', fallingDocument)).diagnostics[0]
    assert.equal(zeroMass.code, 'math.divideByZero')
    assert.deepEqual(zeroMass.data.source, ['gravity', 'right'])
    assert.deepEqual(
      (await change(falling, 2, replace(fallingDocument, '"kg","value":0', '"kg","value":3')))
        .diagnostics,
      [],
    )
    const supported = JSON.stringify({
      ...JSON.parse(fallingDocument),
      gravity: amount('m/s2', 4),
      floor: {
        kind: 'floor',
        height: amount('m', 102),
        accepts: { unit: 'm', min: -200, max: 200 },
        impact: 'land',
      },
    })
    const editSurface = async (version, text) => (await change(falling, version, { text })).diagnostics
    const [under] = await editSurface(3, supported)
    assert.equal(under.code, 'motion.penetration')
    assert.deepEqual(under.data.source, ['height'])
    const timedSurface = supported.replace('"m","value":102', '"s","value":98')
    const [wrongDimension] = await editSurface(4, timedSurface)
    assert.equal(wrongDimension.code, 'unit.mismatch')
    assert.deepEqual(wrongDimension.data.source, ['floor', 'height'])
    assert.deepEqual(await editSurface(5, timedSurface.replace('"s","value":98', '"m","value":98')), [])
    await close(falling)
    const port = (entity, component) => ({
      ref: { kind: 'ref', entity, component },
      clock: tick,
      space: 'scalar',
      range: { min: 0, max: 1, unit: 'normalized' },
    })
    const cell = (id, name) => ({
      kind: 'entity',
      id,
      rules: [],
      components: [{ kind: 'component', id: name, initial: 0 }],
    })
    const content = JSON.stringify({
      version: 1,
      kind: 'signals',
      id: 'Link',
      game: { version: 1, entities: [cell('Water', 'level'), cell('Display', 'meter')], systems: [] },
      bindings: [
        {
          kind: 'bind',
          target: { kind: 'inlet', ...port('Display', 'meter') },
          signal: { kind: 'signal', source: port('Water', 'level'), steps: [] },
        },
      ],
    })
    assert.deepEqual((await open(wireUri, 'json', content)).diagnostics, [])
    const sourceName = content.indexOf('"level"')
    assert.deepEqual(await definitions(wireUri, column(content.lastIndexOf('"level"') + 2)), [
      { uri: wireUri, range: range(sourceName, sourceName + 7) },
    ])
    const atTarget = replace(content, '"scalar"', '"local"')
    const wrongAxis = (await change(wireUri, 2, atTarget)).diagnostics[0]
    assert.equal(wrongAxis.code, 'signal.space')
    assert.deepEqual(wrongAxis.data.source, ['bindings', 0, 'target', 'space'])
    const terrain = JSON.parse(content)
    const gps = cell('GPS', 'east')
    gps.components.push({ kind: 'component', id: 'south', initial: 0 })
    terrain.game.entities[0] = gps
    const locate = (name) => ({
      ...port('GPS', name),
      space: 'Ridge',
      range: { unit: 'm', min: 0, max: 1 },
    })
    const segment = { min: 0, max: 1, count: 2 }
    const humidity = {
      kind: 'scalarField',
      version: 1,
      lattice: { space: { id: 'Ridge', unit: 'm' }, x: segment, z: segment },
      unit: 'normalized',
      values: [0, 0, 1, 1],
      filter: 'linear',
      edge: 'reject',
    }
    const bottom = { kind: 'signal', source: locate('south'), steps: [] }
    terrain.bindings[0].signal = {
      kind: 'signal',
      source: locate('east'),
      steps: [{ kind: 'lookup', field: humidity, z: bottom }],
    }
    const mapText = JSON.stringify(terrain)
    assert.deepEqual((await change(wireUri, 3, { text: mapText })).diagnostics, [])
    const south = mapText.indexOf('"south"')
    assert.deepEqual(await definitions(wireUri, column(mapText.lastIndexOf('"south"') + 2)), [
      { uri: wireUri, range: range(south, south + 7) },
    ])
    bottom.source.space = 'River'
    const other = (await change(wireUri, 4, { text: JSON.stringify(terrain) })).diagnostics[0]
    assert.equal(other.code, 'signal.space')
    assert.deepEqual(other.data.source, ['bindings', 0, 'signal', 'steps', 0, 'z', 'source', 'space'])
    await close(wireUri)
    const closed = await close(uri)
    assert.equal(closed.uri, uri)
    assert.deepEqual(closed.diagnostics, [])
    assert.deepEqual((await complete(uri, row(0, 0))).items, [])
    assert.deepEqual((await close(yaml)).diagnostics, [])
    assert.deepEqual(
      messages.filter((m) => m.uri === yaml).map((m) => m.version),
      [1, 2, 3, 4, 4],
    )
    await session.sendRequest('shutdown')
    await session.sendNotification('exit')
    const [code] = await closing
    assert.equal(code, 0, stderr)
    assert.equal(stderr, '')
    return {
      versions: messages.length,
      selection: first.diagnostics.map((d) => d.range),
      suggested: [item.label, key.label],
    }
  } finally {
    clearTimeout(deadline)
    session.dispose()
    if (server.exitCode === null) server.kill()
  }
}
