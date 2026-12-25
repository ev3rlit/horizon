import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { standardBindings } from '../packages/engine/src/schemas/index.ts'
import { runTests } from '../packages/engine/src/testing/index.ts'

export async function testingExamples(accept, reject) {
  for (const file of ['health', 'wrong-hit']) {
    const path = 'docs/features/testing-framework/examples/' + file + '.tests.yaml'
    const source = parse(await readFile(path, 'utf8'))
    const report = runTests(source)
    assert.equal(report.passed, file === 'health')
    for (const [id, value] of [
      ['tests', source],
      ['testReport', report],
    ]) {
      assert.ok(standardBindings[id].safeParse(value).success)
      accept(id, value, file)
    }
    reject('tests', source, 'no expectations', (doc) => {
      doc.tests[0].checks = []
    })
    reject('tests', source, 'negative time', (doc) => {
      doc.tests[0].checks[1].at = -1
    })
    reject('tests', source, 'inline code is not an expression', (doc) => {
      doc.tests[0].checks[1].condition.left = '() => 70'
    })
    reject('testReport', report, 'empty report', (doc) => {
      doc.cases = []
    })
    reject('testReport', report, 'missing trace', (doc) => {
      delete doc.cases[0].trace
    })
    reject('testReport', report, 'world trace missing its clock', (doc) => {
      delete doc.cases[0].trace[1].tick
    })
    reject('testReport', report, 'world report missing its projection', (doc) => {
      delete doc.cases[0].columns
    })
    if (!report.passed)
      reject('testReport', report, 'missing diagnostic path', (doc) => {
        delete doc.cases[0].failures[0].path
      })
  }
}
