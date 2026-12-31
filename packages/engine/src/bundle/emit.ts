import { attempt } from '../result.js'
import { freeze, checkTree } from '../declarations.js'
import {
  fail,
  identity,
  literal,
  plans,
  ref,
  signed,
  trusted,
  type Choice,
  type Entry,
  type Evidence,
  type Plan,
  type Ref,
  type Report,
} from './data.js'

/** Emit static named imports and link factories. No declaration, expression or host callback is evaluated here. */
export function emit(input: Plan) {
  return attempt(
    () => {
      const plan = trusted(plans, input),
        t = plan.target
      const imports = new Map<string, string>()
      function use(binding: Ref) {
        const { module, name } = ref(binding)
        const header = 'import { ' + name + ' as ',
          tail = ' } from ' + JSON.stringify(module)
        const id = header + tail
        if (!imports.has(id)) imports.set(id, 'b' + imports.size)
        return imports.get(id)!
      }
      const api = (file: string, name: string) =>
        use({ module: 'everlight-engine/bundle/' + file, name })
      const first = plan.variants.flatMap((v) => v.choices)[0]
      if (!first) fail('invalid', ['roots'])
      const runtime = api(first.unit.kind, 'deployment')
      function factory({ unit: u, providers }: Choice) {
        const options = [
          ...Object.entries(u.options).map(([k, v]) => JSON.stringify(k) + ':' + literal(v)),
          ...Object.entries(u.refs).map(([k, v]) => JSON.stringify(k) + ':' + use(v)),
        ]
        const primitives: string[] = [],
          ports: string[] = []
        for (const p of providers) {
          if (p.package !== 'everlight-engine') continue
          const symbol = use(p.entry)
          if (p.family === 'call') primitives.push(symbol)
          if (p.family === 'port')
            ports.push(JSON.stringify(p.id) + ':' + symbol + '[' + JSON.stringify(p.id) + ']')
        }
        const game = u.kind === 'game'
        const call = api(u.kind, game ? 'linkGame' : 'linkOperation')
        const defaults = '{primitives:[' + primitives.join(',') + '],ports:{' + ports.join(',') + '}}'
        const events = [
          ...t.events.filter((e) => e.part === u.id).map((e) => e.name),
          ...t.routes.filter((r) => r.receiver === u.id).map((r) => r.input),
        ]
        const obs = [
          ...t.observations.filter((o) => o.part === u.id),
          ...t.routes
            .filter((r) => r.emitter === u.id)
            .map((r) => ({ kind: 'effect', subject: r.output })),
        ]
        const wrap =
          game && t.interface === 'sealed'
            ? 'if(r.ok)return {ok:true,value:' +
              api('game', 'seal') +
              '(r.value,' +
              literal(events) +
              ',' +
              literal(obs) +
              ')};'
            : ''
        const create =
          '(source)=>{const r=' +
          call +
          '(source,{' +
          options.join(',') +
          '},' +
          defaults +
          ');' +
          wrap +
          'return r}'
        const exec = game ? '' : ',execute:' + api('operation', 'execute')
        const open = t.scope.kind === 'open' ? ',compile' : ''
        return (
          JSON.stringify(u.id) +
          ':((compile)=>({link:()=>compile(' +
          literal(u.source) +
          ')' +
          exec +
          open +
          '}))(' +
          create +
          ')'
        )
      }
      const variants = plan.variants.map(
        (v) => '{revision:' + literal(v.revision) + ',units:{' + v.choices.map(factory).join(',') + '}}',
      )
      const host = t.host ? 'export const start=()=>' + use(t.host) + '(api)' : ''
      const lines = [...imports].map(([id, symbol]) => id.replace(' as  }', ' as ' + symbol + ' }'))
      lines.push(
        'const api=' + runtime + '([' + variants.join(',') + '])',
        'export const {link,execute,compile,select,revision}=api',
        host,
      )
      const entry: Entry = { name: 'deployment.mjs', contents: lines.join('\n') }
      return freeze({ entries: [entry], report: plan.report })
    },
    'compile',
    'bundle.invalid',
  )
}

/** Verify the emitted graph against an independent execution, its imports and actual chunk contributions. */
export function verify(input: Plan, actual: Evidence) {
  return attempt(
    () => {
      const plan = trusted(plans, input)
      checkTree(actual, 2000000, 128)
      if (actual.fingerprint !== plan.fingerprint || !actual.executed) fail('mismatch', ['fingerprint'])
      const expected = new Set(plan.providers.map(identity))
      const seen = new Set(actual.bindings)
      for (const id of expected) if (!seen.has(id)) fail('mismatch', ['bindings', id])
      for (const id of seen) if (!expected.has(id)) fail('mismatch', ['bindings', id])
      if (actual.external.length) fail('mismatch', ['external', actual.external[0]])
      const files = structuredClone(actual.artifacts)
      const byPath = new Map(files.map((a) => [a.path, a]))
      const reachable = new Set(files.filter((a) => a.initial).map((a) => a.path))
      if (!reachable.size || byPath.size !== files.length) fail('mismatch', ['artifacts'])
      for (const path of reachable) {
        const file = byPath.get(path)
        if (
          !file ||
          !/^(?:sha256:)?[a-f0-9]{64}$/.test(file.hash) ||
          !Number.isSafeInteger(file.bytes) ||
          file.bytes <= 0 ||
          !Number.isSafeInteger(file.gzip9) ||
          file.gzip9 <= 0
        )
          fail('mismatch', ['artifacts', path])
        if (
          !Object.keys(file.inputs).length ||
          Object.values(file.inputs).some((n) => !Number.isSafeInteger(n) || n < 0)
        )
          fail('mismatch', ['artifacts', path, 'inputs'])
        for (const other of file.imports) reachable.add(other)
      }
      if (reachable.size !== files.length) fail('mismatch', ['artifacts', 'disconnected'])
      const contributions = new Set(
        files.flatMap((file) =>
          Object.entries(file.inputs)
            .filter(([, bytes]) => bytes > 0)
            .map(([p]) => p),
        ),
      )
      if (!contributions.size) fail('mismatch', ['artifacts', 'inputs'])
      if (actual.resolved)
        for (const p of plan.providers) {
          const file = actual.resolved[p.entry.module]
          if (!file || !contributions.has(file)) fail('mismatch', ['providers', p.entry.module, p.id])
        }
      const direct = []
      for (const [spec, imports] of Object.entries(actual.trace ?? {})) {
        for (const dep of imports) {
          if (!contributions.has(dep.to)) fail('mismatch', ['trace', spec])
          if (dep.from === 'deployment.mjs' || spec.startsWith('everlight-engine/bundle/')) continue
          direct.push({
            key: spec,
            part: 'host',
            phase: 'host',
            reason: dep.kind,
            witness: [dep.from, spec, dep.to],
            parents: [dep.from],
            origin: { part: 'host', revision: plan.fingerprint, path: [], document: [], calls: [] },
          })
        }
      }
      const removed = plan.report.removed.map((row) => {
        const file = actual.resolved?.[row.entry.module]
        return { ...row, absentInOutput: file ? !contributions.has(file) : null }
      })
      const { digest: _, ...report } = plan.report
      const data: Omit<Report, 'digest'> = {
        ...report,
        status: 'verified',
        kept: [...report.kept, ...direct],
        removed,
        artifacts: {
          trace: actual.trace,
          files,
          assets: actual.assets,
          external: actual.external,
          js: files.reduce((n, a) => n + a.bytes, 0),
          gzip9: files.reduce((n, a) => n + a.gzip9, 0),
        },
      }
      return signed(data)
    },
    'compile',
    'bundle.mismatch',
  )
}
