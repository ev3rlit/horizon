import assert from 'node:assert/strict'
import { join } from 'node:path'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run, settle } from './launch.mjs'

await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    let page = await open(1440, 940, '&project=open')
    const backend = process.env.GL ? 'WebGL 2' : 'WebGPU'
    const button = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => button(name).click()
    const dialog = () => page.getByRole('dialog', { name: '화면 의견' })
    const stage = () => page.locator('canvas[data-branch=A][data-ready=true]')
    const pin = (n) => page.locator('.ca-mark[data-feedback=f' + n + '] .ca-pin')
    const list = () => page.locator('button.ca-note')
    const slider = () => page.getByRole('slider', { name: '시간 이동' })
    const ready = async (scene) => {
      await stage().waitFor({ timeout: 60000 })
      assert.equal(await stage().getAttribute('data-backend'), backend)
      assert.equal(await stage().getAttribute('data-scene'), scene)
      assert.equal(await button('면 선택').getAttribute('aria-pressed'), 'true')
    }
    const enter = async (scene) => {
      const entry = page.getByRole('link', { name: '연속 월드 저작' })
      if (process.env.GL) await entry.evaluate((a) => (a.href += '?gl'))
      await entry.click()
      await ready(scene)
    }
    const stroke = async (points, button = 'left') => {
      const box = await stage().boundingBox()
      const [start, ...rest] = points.map(([u, v]) => [box.x + box.width * u, box.y + box.height * v])
      await page.mouse.move(...start)
      await page.mouse.down({ button })
      for (const p of rest) await page.mouse.move(...p, { steps: 5 })
      await page.mouse.up({ button })
    }
    const text = [
      '여섯 번째 계단 앞면의 마감을 살펴주세요.',
      '안내 문구는 화면 오른쪽에 놓아주세요.',
      '이 경로를 따라 유도등을 달아주세요.',
      '원형 장식의 밝기를 낮춰주세요.',
      '이 구간에만 자막을 표시해주세요.',
      '왼쪽 기둥 마감을 확인해주세요.',
      '새 안내 문구를 여기에 표시해주세요.',
    ]
    const add = async (n, points) => {
      await stroke(points)
      const message = text[n - 1]
      await page.getByLabel('의견', { exact: true }).fill(message)
      if (n === 5) await dialog().getByRole('checkbox').check()
      await click('의견 저장')
      await dialog().getByText(message, { exact: true }).waitFor()
      await click('의견 닫기')
      await pin(n).waitFor()
    }
    // Abort after the request succeeds but before the transaction commits.
    // An optimistic UI would show the new pin or remove the old one too early.
    const interruptWrite = (method) =>
      page.evaluate((method) => {
        const original = IDBObjectStore.prototype[method]
        IDBObjectStore.prototype[method] = function (...args) {
          IDBObjectStore.prototype[method] = original
          const request = original.apply(this, args)
          request.addEventListener('success', () => this.transaction.abort(), { once: true })
          return request
        }
      }, method)
    // Compare the actual overlay, including geometry and pin centres, without reading storage.
    const snapshot = async (name) => {
      await stage().waitFor()
      await page.mouse.move(1, 1)
      await settle(page)
      const marks = await page.locator('.ca-mark[data-feedback]').evaluateAll((nodes) =>
        nodes.map((m) => {
          const r = m.querySelector('.ca-anchor').getBoundingClientRect()
          return {
            ...m.dataset,
            number: m.querySelector('.ca-pin').textContent,
            center: [r.x + r.width / 2, r.y + r.height / 2],
            color: m.style.getPropertyValue('--ink'),
            path: m.querySelector('path.ca-spatial-ink')?.getAttribute('d'),
            region: m.querySelector('svg rect')?.getBoundingClientRect().toJSON(),
          }
        }),
      )
      await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
      return { pose: await stage().getAttribute('data-pose'), marks }
    }
    await enter('atrium')
    assert.equal(await button('프로젝트').count(), 0)
    assert.equal(await page.locator('input[type="file"]').count(), 0)
    await add(1, [[0.362, 0.836]])
    await pin(1).click()
    const anchor = await dialog().evaluate((el) => ({ ...el.dataset }))
    assert.equal(anchor.object, 'atrium.stair.6.riser')
    assert.ok(anchor.local && anchor.world)
    await click('의견 닫기')
    await click('영역')
    await click('화면 고정')
    await click('표시 색상')
    await click('민트')
    await add(2, [
      [0.795, 0.282],
      [0.88, 0.433],
    ])
    await click('화살표')
    await click('공간 고정')
    await add(3, [
      [0.315, 0.744],
      [0.384, 0.639],
      [0.475, 0.576],
    ])
    await click('원')
    await add(4, [
      [0.39, 0.341],
      [0.504, 0.535],
    ])
    await click('의견 목록')
    await slider().press('ArrowRight')
    assert.equal(await slider().inputValue(), '121')
    await click('목록 닫기')
    await click('댓글')
    await add(5, [[0.16, 0.22]])
    const home = await snapshot('saved')
    assert.deepEqual(
      home.marks.map((m) => [m.number, m.shape, m.space]),
      [
        ['1', 'select', 'space'],
        ['2', 'region', 'screen'],
        ['3', 'arrow', 'space'],
        ['4', 'ellipse', 'space'],
        ['5', 'comment', 'screen'],
      ],
    )
    assert.equal(home.marks[1].color, '#77e7c0')
    assert.ok(home.marks[1].region.width > 10)
    await stroke(
      [
        [0.55, 0.7],
        [0.585, 0.72],
      ],
      'right',
    )
    await page.mouse.wheel(0, -80)
    await page.waitForFunction((fov) => {
      const c = document.querySelector('canvas[data-branch=A][data-ready=true]')
      return c && JSON.parse(c.dataset.pose).fov < fov
    }, JSON.parse(home.pose).fov)
    const moved = await snapshot('before-reload')
    assert.notEqual(JSON.parse(moved.pose).yaw, JSON.parse(home.pose).yaw)
    for (const [i, mark] of home.marks.entries()) {
      if (mark.space === 'screen') assert.deepEqual(moved.marks[i], mark)
      else assert.notDeepEqual(moved.marks[i].center, mark.center)
      if (mark.projected) {
        assert.ok(mark.path && moved.marks[i].path)
        assert.notEqual(moved.marks[i].path, mark.path)
      }
    }

    // The previous one-day capture lifetime must not hide saved work.
    const afterTwoDays = Date.now() + 48 * 60 * 60 * 1000
    await page.clock.setFixedTime(new Date(afterTwoDays))
    await page.reload()
    await ready('atrium')
    assert.equal(await page.evaluate(() => Date.now()), afterTwoDays)
    await click('펜')
    assert.equal(await button('공간 고정').getAttribute('aria-pressed'), 'true')
    const reloaded = await snapshot('reloaded')
    assert.deepEqual(reloaded, moved)
    await pin(1).click()
    assert.deepEqual(await dialog().evaluate((el) => ({ ...el.dataset })), anchor)
    await click('의견 닫기')
    await click('의견 목록')
    assert.equal(await slider().inputValue(), '121')
    assert.equal(await list().count(), 5)
    for (const message of text.slice(0, 5)) await list().filter({ hasText: message }).waitFor()
    assert.match(await list().filter({ hasText: text[4] }).innerText(), /\[121, 181\)/)
    await list().filter({ hasText: text[3] }).click()
    await dialog().getByText(text[3], { exact: true }).waitFor()
    await click('의견 닫기')
    assert.deepEqual(await snapshot('recalled'), home)

    await click('운반대 시험')
    await page.locator('canvas[data-scene=passage][data-ready=true]').waitFor()
    assert.equal(await page.locator('.ca-mark[data-feedback]').count(), 0)
    await click('펜')
    await add(6, [
      [0.302, 0.351],
      [0.29, 0.409],
      [0.302, 0.492],
    ])
    await click('전체 작업 공간')
    await click('A · 플레이 시점 변경')
    await click('플레이 화면')
    const passage = await snapshot('passage')
    assert.equal(passage.marks[0].space, 'space')
    assert.ok(passage.marks[0].path)
    // Reopen through the project picker in a new tab. No session storage or page state survives.
    await page.getByRole('link', { name: '월드 열기' }).click()
    await page.getByRole('link', { name: '연속 월드 저작' }).waitFor()
    const previous = page
    page = await open(1440, 940, '&project=open', previous)
    await previous.close()
    await enter('passage')
    const reopened = await snapshot('reopened')
    assert.deepEqual(reopened, passage)
    await pin(6).click()
    await dialog().getByText(text[5], { exact: true }).waitFor()
    await interruptWrite('delete')
    await click('의견 삭제')
    await page.getByRole('alert').filter({ hasText: '삭제하지 못했습니다' }).waitFor()
    await pin(6).waitFor()
    await dialog().getByText(text[5], { exact: true }).waitFor()
    await click('의견 삭제')
    await dialog().waitFor({ state: 'hidden' })
    await pin(6).waitFor({ state: 'hidden' })
    await click('계단 홀')
    await page.locator('canvas[data-scene=atrium][data-ready=true]').waitFor()
    await page.reload()
    await ready('atrium')
    assert.deepEqual(await snapshot('after-delete'), home)
    await click('의견 목록')
    assert.equal(await list().count(), 5)
    assert.equal(await list().filter({ hasText: text[5] }).count(), 0)
    await click('목록 닫기')
    await click('댓글')
    await stroke([[0.73, 0.19]])
    const draft = page.getByLabel('의견', { exact: true })
    await draft.fill(text[6])
    await interruptWrite('add')
    await click('의견 저장')
    await page.getByRole('alert').filter({ hasText: '저장하지 못했습니다' }).waitFor()
    assert.equal(await draft.inputValue(), text[6])
    assert.equal(await pin(7).count(), 0)
    await click('의견 저장')
    await dialog().getByText(text[6], { exact: true }).waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.reload()
    await ready('atrium')
    await pin(7).click()
    await dialog().getByText(text[6], { exact: true }).waitFor()
    await click('의견 닫기')
    const final = await snapshot('resaved')
    assert.deepEqual(final.marks.slice(0, 5), home.marks)
    assert.deepEqual(
      final.marks.map((m) => m.number),
      ['1', '2', '3', '4', '5', '7'],
    )
    // A previous version saved local copies under their own URL. Seed one
    // directly, with an f1 that must never replace the personal f1.
    const personalURL = page.url()
    const copyURL = new URL(personalURL)
    const legacy = '이전 사본의 계단 의견'
    const copy = await page.evaluate(
      async ({ legacy, pose }) => {
        const read = (request) =>
          new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          })
        const personal = await read(indexedDB.open('everlight.continuous.facility.editor'))
        const entry = await read(personal.transaction('notes').objectStore('notes').get(1))
        personal.close()
        entry.note.intent = legacy
        Object.assign(entry.note.frame, { host: 'project', owner: 1, device: 1, serial: 1, frame: 0 })
        const id = crypto.randomUUID()
        const request = indexedDB.open('everlight.continuous.facility.copy.' + id, 1)
        request.onupgradeneeded = () => {
          const db = request.result
          db.createObjectStore('notes', { keyPath: 'key', autoIncrement: true }).add(entry)
          const values = { common: 2400, east: 2400, west: 2400, tree: 3, light: 550, material: 'v1' }
          const main = { revision: 103, values }
          const cart = { wing: 'east', x: 0, y: 1, z: 3 }
          const passage = { wing: 'east', yaw: 0 }
          db.createObjectStore('project').add(
            {
              kind: 'everlight.continuous.project',
              version: 1,
              scene: 'facility',
              world: { main, draft: values, cart },
              view: { location: 'atrium', pose, passage, mode: 'screen', time: 147 },
            },
            'header',
          )
        }
        ;(await read(request)).close()
        return id
      },
      { legacy, pose: JSON.parse(moved.pose) },
    )
    copyURL.searchParams.set('copy', copy)
    await page.goto(copyURL.href)
    await ready('atrium')
    assert.equal(await page.getByTestId('authoring').getAttribute('data-revision'), '103')
    const restoredCopy = await snapshot('legacy-copy')
    assert.deepEqual(restoredCopy, { pose: moved.pose, marks: [moved.marks[0]] })
    await pin(1).click()
    await dialog().getByText(legacy, { exact: true }).waitFor()
    await click('의견 삭제')
    await pin(1).waitFor({ state: 'detached' })
    await click('댓글')
    await add(2, [[0.73, 0.19]])
    await page.reload()
    await ready('atrium')
    assert.equal(await pin(1).count(), 0)
    await pin(2).click()
    await dialog().getByText(text[1], { exact: true }).waitFor()
    await page.getByRole('link', { name: '개인 작업 열기' }).click()
    await page.waitForURL(personalURL)
    await ready('atrium')
    assert.deepEqual(await snapshot('personal-return'), final)
    await pin(1).click()
    await dialog().getByText(text[0], { exact: true }).waitFor()
    await save('persistence', {
      backend,
      afterTwoDays,
      anchor,
      home,
      moved,
      reloaded,
      passage,
      reopened,
      final,
      restoredCopy,
    })
    console.log(
      JSON.stringify({ backend, reloads: 4, tabs: 2, restored: final.marks.length, legacy: true }),
    )
  }),
)
