import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = 'docs/features/ta'
const read = (name) => readFileSync(resolve(root, name), 'utf8')
const index = read('README.md')
const docs = readdirSync(root).filter((name) => name.endsWith('.md'))
const features = docs.filter((name) => /^\d\d-/.test(name)).sort()

test('TA index covers 26 keyword areas and three decision documents', () => {
  const expected = [
    38, 41, 42, 21, 23, 40, 23, 24, 18, 25, 41, 28, 27, 26, 25, 34, 20, 31, 33, 26, 25, 24, 36, 29, 37,
    55,
  ]
  assert.equal(features.length, 29)
  const rows = index.split('\n').filter((line) => line.startsWith('| TA-'))
  assert.equal(rows.length, 29)
  const terms = []
  const linksByKeyword = new Map()
  for (const [i, name] of features.entries()) {
    const n = String(i + 1).padStart(2, '0')
    const body = read(name)
    assert.ok(name.startsWith(n + '-') && body.startsWith('# TA-' + n + ' · '), name)
    assert.ok(rows[i].includes('](' + name + ')'), name)
    if (i >= expected.length) continue
    for (const section of ['현재 구현과 경계', '입력과 출력', '기술 키워드', '수용 기준'])
      assert.ok(body.includes('\n## ' + section + '\n'), name + ' ' + section)
    const list = body.split('\n## 기술 키워드\n')[1].split('\n## ')[0]
    const keywords = [...list.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])
    assert.equal(keywords.length, expected[i], name)
    assert.equal(new Set(keywords).size, keywords.length, name)
    assert.ok(rows[i].endsWith('| ' + expected[i] + ' |'), name)
    for (const term of keywords) {
      const references = linksByKeyword.get(term) ?? []
      references.push(name)
      linksByKeyword.set(term, references)
    }
    terms.push(...keywords)
  }
  assert.equal(terms.length, 792)
  assert.equal(linksByKeyword.size, 779)
  // A count alone cannot catch replacing a keyword with an unrelated one
  // or moving a shared term into the wrong feature.
  const finder = read('keywords.ko.md')
  for (const [, term, links] of finder.matchAll(/^\| `([^`]+)` \| (.+) \|$/gm)) {
    const destinations = [...links.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1])
    assert.deepEqual(destinations, linksByKeyword.get(term), term)
    linksByKeyword.delete(term)
  }
  assert.deepEqual([...linksByKeyword.keys()], [])
})

test('TA comparison, priorities and architecture keep their reference coverage', () => {
  const matrix = read(features[26])
  const ratings = matrix.split('\n').filter((line) => line.includes('★'))
  assert.equal(ratings.length, 21)
  for (const row of ratings) assert.match(row, /\| ★{1,5} \| ★{1,5} \|/)
  const priorities = [...read(features[27]).matchAll(/^\| (\d+) \| \[/gm)].map((m) => Number(m[1]))
  assert.deepEqual(
    priorities,
    Array.from({ length: 15 }, (_, i) => i + 1),
  )
  const architecture = read(features[28])
  for (const stage of [
    'Real World Reference',
    'Geological Generation',
    'Environmental Data',
    'Geometry',
    'Materials',
    'Ecosystem',
    'World Processing',
    'Real-Time Rendering',
    'Atmosphere & Weather',
    'Camera & Color Science',
    'Validation & Optimization',
  ])
    assert.ok(architecture.includes(stage), stage)
})

test('All local TA references point to existing docs, source, tests, worlds or captures', () => {
  for (const name of docs) {
    for (const [, url] of read(name).matchAll(/\]\(([^)]+)\)/g)) {
      if (url.startsWith('https://')) continue
      assert.ok(existsSync(resolve(root, url.split('#')[0])), name + ' → ' + url)
    }
  }
})
