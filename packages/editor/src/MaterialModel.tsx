import { returnToMaterial } from './model/material-plane'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createMaterialStage, lights, type MaterialView, type MaterialLight } from './material-stage'
import { download, type MaterialDesk, type Frame } from './material-desk'
import {
  assignModel,
  furnishFacade,
  assigned,
  openMaterialPreview,
  saveMaterialPreview,
  attributes,
  decodeMaterialSky,
  exportModelPreview,
  loadMaterialMeshes,
  mappings,
  materialModel,
  meshMask,
  renderMaterialModel,
  setModelShape,
  shapes,
  type ModelPreview,
} from './material-model'
function Stage({ renderDocument, finish, digest, light, inputs, onTiming }: MaterialView) {
  const target = useRef<HTMLCanvasElement>(null)
  const stage = useRef<ReturnType<typeof createMaterialStage> | undefined>(undefined)
  const [status, report] = useState('')
  useEffect(
    () => () => {
      stage.current?.dispose()
      stage.current = undefined
    },
    [],
  )
  useEffect(() => {
    const controller = new AbortController()
    const active = (stage.current ??= createMaterialStage())
    report('조명 계산 중…')
    void active
      .draw({ renderDocument, finish, digest, light, inputs, onTiming }, controller.signal)
      .then((image) => {
        if (!image || controller.signal.aborted) return
        target.current?.getContext('2d')?.putImageData(image, 0, 0)
        report('')
      })
      .catch((error) => {
        if (!controller.signal.aborted) report(error instanceof Error ? error.message : String(error))
      })
    return () => controller.abort()
  }, [renderDocument, finish, digest, light, inputs, onTiming])
  return (
    <figure>
      <canvas aria-label="3D 표면" ref={target} data-ready={!status} width={384} height={384} />
      {status && <figcaption>{status}</figcaption>}
    </figure>
  )
}

type Props = { desk: MaterialDesk; mode: string; id: string }
function drawError(desk: MaterialDesk, error: unknown) {
  desk.error(error instanceof Error ? error.message : String(error))
}
function MeshView({
  desk,
  mode,
  frame,
  distance,
  size = 288,
}: {
  desk: MaterialDesk
  mode: string
  frame: Frame
  distance?: number
  size?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<ReturnType<typeof renderMaterialModel> | undefined>(undefined)
  const model = materialModel(desk)
  const brush = useRef(false)
  const tick = desk.snapshot()
  useEffect(() => {
    const target = canvas.current
    if (!target) return
    try {
      const raster = renderMaterialModel(model, frame, size, mode === 'uv', distance)
      overlay.current = raster
      target.getContext('2d')!.putImageData(new ImageData(raster.pixels, size, size), 0, 0)
    } catch (error) {
      overlay.current = undefined
      target.getContext('2d')?.clearRect(0, 0, size, size)
      target.title = String(error)
    }
  }, [tick, mode, distance, size, frame, model])
  function pick(e: React.PointerEvent<HTMLCanvasElement>) {
    const b = e.currentTarget.getBoundingClientRect()
    const hit = overlay.current?.hit(
      ((e.clientX - b.left) * size) / b.width,
      ((e.clientY - b.top) * size) / b.height,
    )
    if (!hit) return
    model.pick = hit
    if (model.brush) {
      const marks = model.strokes.get(hit.part) ?? []
      marks.push({
        center: hit.point,
        radiusM: model.radius,
        value: 1,
        mode: model.erase ? 'erase' : 'max',
      })
      model.strokes.set(hit.part, marks)
    } else {
      const slot = assigned(model, hit.part, hit.face)
      const as = slot ? slot.as : desk.state.out?.ref
      if (as && (!slot || slot.frame.digest === desk.state.digest)) desk.select(as)
    }
    desk.refresh()
  }
  return (
    <canvas
      aria-label={mode === 'uv' ? 'UV 좌표' : '메시 표면 선택'}
      width={size}
      height={size}
      ref={canvas}
      style={{
        display: 'block',
        width: '100%',
        maxWidth: mode === 'slots' ? 640 : 384,
        aspectRatio: '1',
        cursor: 'crosshair',
        touchAction: 'none',
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        brush.current = model.brush
        pick(e)
      }}
      onPointerMove={(e) => {
        if (brush.current && e.buttons) pick(e)
      }}
      onLostPointerCapture={() => {
        brush.current = false
      }}
    />
  )
}

export default function MaterialModel({ desk, mode, id }: Props) {
  useSyncExternalStore(desk.subscribe, desk.snapshot)
  const model = materialModel(desk)
  const [attribute, choose] = useState<keyof typeof attributes>('height')
  const [approval, accept] = useState<string>()
  const frame = desk.current
  const digest = frame?.digest
  const stamp = JSON.stringify([
    desk.state.digest,
    desk.inputs,
    digest,
    model.mapping,
    model.shape,
    model.depth,
    model.scale,
    model.meshes.map((mesh) => [mesh.id, mesh.positions.length, mesh.indices.length]),
    [...model.slots].map(([key, s]) => [key, s.frame.digest, s.inputs]),
  ])
  const approve =
    approval === stamp &&
    !desk.busy &&
    desk.state.valid &&
    !!desk.extentM &&
    digest === desk.state.digest
  const onTiming = useCallback(
    (ms: number | null) => {
      if (!digest || desk.current?.digest !== digest) return
      if (desk.timing?.digest === digest && desk.timing.ms === ms) return
      desk.timing = { digest, ms }
      desk.refresh()
    },
    [desk, digest],
  )
  const selection = model.pick
  const region = selection && assigned(model, selection.part, selection.face)
  const preview3d = mode === 'stage' && model.hardware && frame?.report.renderDocument
  function change(update: Partial<ModelPreview>) {
    Object.assign(model, update)
    desk.refresh()
  }
  function handle(run: () => unknown) {
    try {
      run()
      desk.refresh()
    } catch (e) {
      drawError(desk, e)
    }
  }
  const slider = (
    name: string,
    key: 'yaw' | 'pitch' | 'distance' | 'scale' | 'exposure' | 'azimuth' | 'depth' | 'radius',
    min: number,
    max: number,
    step: number,
  ) => (
    <label>
      {name}
      <input
        aria-label={name}
        type="range"
        value={model[key]}
        min={min}
        max={max}
        step={step}
        onChange={(e) => change({ [key]: e.currentTarget.valueAsNumber, hardware: false })}
      />
      <output>{model[key].toFixed(step < 0.01 ? 3 : 2)}</output>
    </label>
  )
  const camera = (
    <>
      {slider('회전', 'yaw', -3.14, 3.14, 0.01)}
      {slider('고도', 'pitch', -1.56, 1.56, 0.01)}
      {slider('거리 m', 'distance', 1.4, 6, 0.05)}
    </>
  )
  const shape = (
    <label>
      형상
      <select
        aria-label="미리보기 형상"
        value={model.shape}
        onChange={(e) => handle(() => setModelShape(model, e.target.value as ModelPreview['shape']))}
      >
        {Object.entries(shapes).map(([k, v]) => (
          <option key={k} disabled={k === 'custom' && !model.custom} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  )
  const light = (
    <label>
      조명
      <select
        aria-label="3D 조명"
        value={model.light}
        onChange={(e) => change({ light: e.target.value as MaterialLight })}
      >
        {Object.entries(lights).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <section
      data-model-panel={id}
      style={{ display: 'grid', gap: 8, minWidth: 0, alignContent: 'start' }}
    >
      {desk.message && (
        <button className="mt-error" role="alert" onClick={() => desk.error('')}>
          {desk.message}
        </button>
      )}
      {frame && frame.digest !== desk.state.digest && (
        <small>
          이전 판 표시 중 · {frame.finish} · {frame.digest.slice(0, 10)}
        </small>
      )}
      {mode === 'stage' && (
        <div>
          <button aria-pressed={model.hardware} onClick={() => change({ hardware: true })}>
            WebGL 구와 평면
          </button>
          <button aria-pressed={!model.hardware} onClick={() => change({ hardware: false })}>
            메시 선택
          </button>
          {light}
        </div>
      )}
      <div className="mt-model-frame">
        {!frame ? (
          <span>표면을 계산하고 있습니다.</span>
        ) : preview3d ? (
          <Stage
            renderDocument={preview3d}
            finish={frame.finish}
            digest={frame.digest}
            light={model.light}
            inputs={desk.inputs}
            onTiming={onTiming}
          />
        ) : mode === 'distance' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 6 }}>
            {[1.65, 2.5, 4, 6].map((distance) => (
              <div key={distance}>
                <MeshView desk={desk} frame={frame} mode={mode} size={150} distance={distance} />
                {distance} m
              </div>
            ))}
          </div>
        ) : (
          <MeshView desk={desk} frame={frame} mode={mode} size={mode === 'slots' ? 512 : 288} />
        )}
      </div>
      {mode === 'stage' && (
        <>
          {!preview3d && (
            <>
              {shape}
              {camera}
            </>
          )}
          <div>
            {(['shape', 'light', 'slots', 'mapping', 'uv', 'distance'] as const).map((name, i) => (
              <button key={name} onClick={() => desk.open(name)}>
                {['형상', '조명', '할당', '매핑', 'UV', '거리'][i]}
              </button>
            ))}
          </div>
        </>
      )}
      {mode === 'shape' && (
        <>
          {shape}
          <label>
            GLB 메시 불러오기
            <input
              type="file"
              accept=".glb,model/gltf-binary"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0]
                if (!file) return
                try {
                  model.custom = await loadMaterialMeshes(file)
                  setModelShape(model, 'custom')
                  desk.refresh()
                } catch (error) {
                  drawError(desk, error)
                }
              }}
            />
          </label>
          <small>
            {model.meshes.length}개 파트 · {model.meshes.reduce((n, m) => n + m.indices.length / 3, 0)}개
            삼각형 · 형상마다 할당과 브러시를 따로 유지합니다.
          </small>
          {model.shape === 'custom' && <small>미리보기와 GLB의 가장 긴 축을 1 m로 맞춥니다.</small>}
          {slider('높이 변위 m', 'depth', -0.2, 0.2, 0.005)}
          {camera}
        </>
      )}
      {mode === 'light' && (
        <>
          {light}
          {slider('광원 방향', 'azimuth', -3.14, 3.14, 0.01)}
          {slider('노출 EV', 'exposure', -6, 6, 0.1)}
          <label>
            HDRI 불러오기
            <input
              type="file"
              accept=".hdr"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0]
                if (!file) return
                try {
                  change({
                    sky: decodeMaterialSky(new Uint8Array(await file.arrayBuffer()), file.name),
                    hardware: false,
                    light: 'sky',
                  })
                } catch (error) {
                  drawError(desk, error)
                }
              }}
            />
          </label>
          {model.sky && (
            <button onClick={() => change({ sky: undefined })}>{model.sky.name} 해제</button>
          )}
          <small>방향, 노출, HDRI는 메시 선택 뷰에 적용됩니다.</small>
        </>
      )}
      {mode === 'distance' && (
        <>
          {shape}
          {camera}
        </>
      )}
      {mode === 'uv' && (
        <>
          {shape}
          <small>UV 차트에서 삼각형을 선택하면 할당 대상이 바뀝니다.</small>
        </>
      )}
      {(mode === 'slots' || mode === 'mapping' || mode === 'uv' || (mode === 'stage' && !preview3d)) && (
        <>
          <small>
            {selection
              ? model.meshes[selection.part].id +
                ' · 면 ' +
                selection.face +
                ' → ' +
                (region?.path ?? desk.path) +
                ' / ' +
                (region?.as ?? desk.state.out?.ref)
              : '표면을 클릭해 파트와 면을 선택하세요.'}
          </small>
          {selection && (
            <button
              onClick={() =>
                handle(() => {
                  if (region && region.frame.digest !== desk.state.digest) {
                    if (!desk.load(region.file)) return
                    desk.path = region.path
                    desk.inputs = { ...region.inputs }
                    desk.schedule()
                  }
                  const as = region?.as ?? desk.state.out?.ref
                  if (as) desk.select(as)
                  returnToMaterial(desk.editor)
                })
              }
            >
              원본 함수 찾기
            </button>
          )}
        </>
      )}
      {(mode === 'slots' || mode === 'shape') && (
        <>
          <button
            onClick={() =>
              handle(() =>
                download(model.shape + '.material-model.json', saveMaterialPreview(model, desk)),
              )
            }
          >
            형상·할당·브러시 저장
          </button>
          <label>
            모델 선언 열기
            <input
              type="file"
              accept=".json"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0]
                if (!file) return
                e.currentTarget.value = ''
                try {
                  await openMaterialPreview(model, JSON.parse(await file.text()))
                  desk.refresh()
                } catch (error) {
                  drawError(desk, error)
                }
              }}
            />
          </label>
          <small>현재 형상의 함수 선언과 입력값을 저장합니다. 외부 HDRI는 별도로 불러오세요.</small>
        </>
      )}
      {mode === 'slots' && (
        <>
          {shape}
          {mode === 'slots' && model.shape === 'building' && (
            <button onClick={() => handle(() => furnishFacade(desk, model))}>
              빈 창·창틀·기단에 예제 재질 채우기
            </button>
          )}
          <label>
            원본 에셋
            <select value="" onChange={(e) => desk.loadAsset(e.target.value)}>
              <option disabled value="">
                저장한 선언 열기
              </option>
              {desk.assets.map((a) => (
                <option key={a.path}>{a.path}</option>
              ))}
            </select>
          </label>
          <small>
            현재 선언의 베이크를 고정합니다. 면, 파트, 전체 순서로 우선합니다. 할당은 지금 열린
            미리보기에서 유지됩니다.
          </small>
          {(['object', 'part', 'face'] as const).map((scope, i) => (
            <div key={scope}>
              <button
                disabled={!selection && i > 0}
                onClick={() => handle(() => assignModel(desk, model, scope))}
              >
                {['전체', '파트', '면'][i]}에 할당
              </button>
              <button
                disabled={!selection && i > 0}
                onClick={() => handle(() => assignModel(desk, model, scope, true))}
              >
                해제
              </button>
            </div>
          ))}
          <details>
            <summary>저장된 할당 · {model.slots.size}</summary>
            {[...model.slots].map(([key, s]) => (
              <p key={key}>
                {key === '*' ? '전체' : model.meshes[Number(key.split('/')[0])]?.id + ' (' + key + ')'} ·{' '}
                {s.path} / {s.as}
              </p>
            ))}
          </details>
          <label>
            <input
              type="checkbox"
              checked={approve}
              disabled={desk.busy || !desk.state.valid || !desk.extentM || digest !== desk.state.digest}
              onChange={(e) => accept(e.target.checked ? stamp : undefined)}
            />
            정적 PBR 내보내기 시 함수와 폴리곤을 텍스처와 삼각형으로 변환합니다. 시드와 입력은 고정하고,
            선택·이력·환경·광학 경계와 산란은 제외합니다.
          </label>
          <button
            disabled={!approve || !frame}
            onClick={() =>
              handle(() => {
                if (!frame || !approve) return
                const file = exportModelPreview(model, frame)
                download(frame.finish + '.glb', file.bytes)
              })
            }
          >
            GLB 내보내기
          </button>
          <button onClick={() => desk.open('mapping')}>형상 마스크와 브러시</button>
        </>
      )}
      {mode === 'mapping' && (
        <>
          <label>
            투영
            <select
              value={model.mapping}
              onChange={(e) =>
                change({ mapping: e.target.value as ModelPreview['mapping'], hardware: false })
              }
            >
              {Object.entries(mappings).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {slider('반복 배율', 'scale', 0.25, 8, 0.25)}
          {slider('높이 변위 m', 'depth', -0.2, 0.2, 0.005)}
          <label>
            <input
              type="checkbox"
              checked={model.brush}
              onChange={(e) => {
                change({ brush: e.target.checked, hardware: false })
                if (e.target.checked) choose('paint')
              }}
            />
            3D 표면에 그리기
          </label>
          {model.brush && (
            <>
              {slider('반경 m', 'radius', 0.01, 0.5, 0.01)}
              <label>
                <input
                  type="checkbox"
                  checked={model.erase}
                  onChange={(e) => change({ erase: e.target.checked })}
                />
                지우개
              </label>
              <button onClick={() => handle(() => model.strokes.get(selection?.part ?? 0)?.pop())}>
                마지막 획 취소
              </button>
            </>
          )}
          <label>
            형상 속성
            <select
              value={attribute}
              onChange={(e) => choose(e.target.value as keyof typeof attributes)}
            >
              {Object.entries(attributes).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={!frame}
            onClick={() =>
              handle(() => {
                if (
                  frame &&
                  desk.add('imageMask@1', {
                    width: 64,
                    height: 64,
                    values: meshMask(model, attribute, frame),
                    mapping: 'uv',
                    strokes: [],
                    filters: [],
                  })
                )
                  returnToMaterial(desk.editor)
              })
            }
          >
            선택 파트의 UV 마스크로 추가
          </button>
        </>
      )}
    </section>
  )
}
