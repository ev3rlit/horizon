import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../../../examples/procedural-modeling/armor'
import {
  inspectModelArguments,
  materializeModel,
  openModelDocument,
  pickModelFace,
  proposeModelEdit,
  solidVolume,
  type ModelArtifact,
} from '../../engine/src/modeling/index'
import { value, problem } from '../../../tests/support/operation'
import { confirmModelPreview, projectModelPreview } from '../src/host/model-preview'

test('P3-D one pixel resolves a placed face, its shared editable source and a fresh display revision', async (t) => {
  const scope = { id: 'declaration/armor', generation: 3 }
  const doc = value(openModelDocument(armorSource(), { scope }))
  t.after(() => doc.dispose())
  const paint = () =>
    doc.present({
      view: 'inspector',
      device: 0,
      async submit(model) {
        return {
          value: value(materializeModel(model.parts, model.plan.revision)),
          confirmed: Promise.resolve(model.plan.revision + 2),
          release() {},
        }
      },
    })
  const first = value(await paint())
  const preview = value(doc.retain())
  const screen = projectModelPreview(preview.value.artifact, -0.44, 0.6, 560, 380)
  const pixel = [392, 167] as const
  const hit = screen.hit(...pixel)!
  const { part, face } = value(doc.pick(first, hit))
  assert.equal(part, 'starboard')
  assert.deepEqual(face, ['plate', 'face', '+Y'])
  assert.equal(screen.hit(0, 0), undefined)
  const offset = (pixel[1] * 560 + pixel[0]) * 4
  const baseColor = screen.color().slice(offset, offset + 4)
  const selectedColor = screen.color(part, JSON.stringify(face)).slice(offset, offset + 4)
  assert.equal(selectedColor[3], 255)
  assert.notDeepEqual(baseColor, selectedColor)
  const model = doc.read().model
  const field = inspectModelArguments(model, part).find(
    (arg) => arg.call === 'plate' && arg.field === 'width',
  )!
  assert.deepEqual(field.path, ['program', 'compose', 0, 'options', 'width'])
  assert.deepEqual(field.affects, ['port', 'starboard'])
  const edit = proposeModelEdit(model.plan, scope, field, 8)
  const changed = value(value(doc.stage(edit)).complete()).model
  assert.equal(solidVolume(changed.parts[1].solid), 192)
  const second = value(await paint())
  assert.equal(problem(doc.pick(first, hit)).code, 'model.staleDisplay')
  const current = value(doc.retain())
  const edited = projectModelPreview(current.value.artifact, -0.44, 0.6, 560, 380)
  assert.deepEqual(value(doc.pick(second, edited.hit(...pixel)!)).face, face)
  assert.notDeepEqual(edited.color(), screen.color())
  assert.equal(solidVolume(value(doc.undo(1)).model.parts[1].solid), 240)
  preview.release()
  current.release()
})

test('P3-D preview depth selects the front instance even when the hidden surface is drawn last', (t) => {
  const doc = value(openModelDocument(armorSource('query'), { scope: { id: 'two', generation: 2 } }))
  t.after(() => doc.dispose())
  const artifact = value(materializeModel(doc.read().model.parts, 0))
  for (const frontFirst of [false, true]) {
    const layers: ModelArtifact = {
      ...artifact,
      instances: artifact.instances.map((item, i) => ({
        ...item,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, i === Number(!frontFirst) ? 10 : 0],
      })),
    }
    const map = projectModelPreview(layers, 0, 0, 200, 200)
    const selected = value(pickModelFace(layers, map.hit(100, 100)!))
    assert.equal(selected.part, frontFirst ? 'port' : 'starboard')
    assert.deepEqual(selected.face, ['plate', 'face', '+Z'])
  }
})

test('P3-D only a successful 2D write can replace the confirmed viewport and its hit map', async (t) => {
  const scope = { id: 'inspector', generation: 1 }
  const doc = value(openModelDocument(armorSource(), { scope }))
  t.after(() => doc.dispose())
  const width = 280,
    height = 190
  const events: string[] = []
  let pixels: Uint8ClampedArray | undefined
  const draw = (mode: 'normal' | 'missing' | 'lost' | 'throw', yaw: number) => {
    let schedule!: (callback: FrameRequestCallback) => void
    const queued = new Promise<FrameRequestCallback>((resolve) => {
      schedule = resolve
    })
    const clock = {
      requestAnimationFrame(frame: FrameRequestCallback) {
        schedule(frame)
        return 1
      },
      cancelAnimationFrame() {
        events.push('cancel')
      },
    }
    const canvas = {
      width,
      height,
      getContext(type: string) {
        assert.equal(type, '2d')
        if (mode === 'missing') return null
        return {
          isContextLost: () => mode === 'lost',
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData(image: ImageData, x: number, y: number) {
            events.push('write at ' + (doc.read().view?.frame ?? 'opening'))
            assert.deepEqual([x, y], [0, 0])
            if (mode === 'throw') throw Error('canvas write failed')
            pixels = image.data
          },
        }
      },
    } as unknown as HTMLCanvasElement
    const mesh = value(materializeModel(doc.read().model.parts, doc.read().model.plan.revision))
    const map = projectModelPreview(mesh, yaw, 0.6, width, height)
    const outcome = doc.present({
      view: 'inspector',
      device: 0,
      async submit(_, signal) {
        return {
          value: mesh,
          confirmed: confirmModelPreview(canvas, map, 'starboard', '', signal, clock),
          release() {},
        }
      },
    })
    return { map, queued, outcome }
  }
  const first = draw('normal', -0.44)
  const start = await first.queued
  assert.equal(doc.read().view, undefined)
  assert.equal(pixels, undefined)
  start(42.7)
  const confirmed = value(await first.outcome)
  assert.equal(confirmed.frame, 42)
  assert.deepEqual(events, ['write at opening'])
  assert.deepEqual(pixels, first.map.color('starboard', ''))
  const saved = pixels
  const hit = first.map.hit(196, 83)!
  assert.equal(value(doc.pick(confirmed, hit)).part, 'starboard')
  for (const mode of ['missing', 'lost', 'throw'] as const) {
    const attempt = draw(mode, 0.77)
    ;(await attempt.queued)(43)
    const failure = problem(await attempt.outcome)
    if (mode !== 'throw') assert.equal(failure.code, 'editor.modelCanvas')
    assert.equal(doc.read().view, confirmed)
    assert.equal(pixels, saved)
    assert.equal(value(doc.pick(confirmed, hit)).part, 'starboard')
  }
  assert.deepEqual(events, ['write at opening', 'write at 42'])
  const old = draw('normal', 0.41)
  const late = await old.queued
  const retry = draw('normal', 0.77)
  const recover = await retry.queued
  assert.ok(!(await old.outcome).ok)
  late(44)
  assert.equal(pixels, saved)
  recover(45)
  const next = value(await retry.outcome)
  assert.equal(next.frame, 45)
  assert.deepEqual(events, ['write at opening', 'write at 42', 'cancel', 'write at 42'])
  assert.deepEqual(pixels, retry.map.color('starboard', ''))
  assert.notDeepEqual(pixels, saved)
  assert.equal(problem(doc.pick(confirmed, hit)).code, 'model.staleDisplay')
})
