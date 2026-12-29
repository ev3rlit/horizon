import { useEffect, useMemo, useRef, useState } from 'react'
import {
  compareMaterial,
  exportMaterialMap,
  materialExportLoss,
  materialSamples,
  restoreMaterial,
  resampleMaterial,
  writeMaterialX,
  type MaterialComparison,
  type MaterialGraphCommand,
  type MaterialMap,
  type MaterialSampleSet,
  type MaterialTile,
  type MaterialToolRequest,
  type MaterialToolReport,
  type MaterialXGraph,
  type Node,
  type Surface,
  type searchMaterials,
} from '@everlight/rendering/material'
import { download, draw, picture, type MaterialDesk } from './material-desk'
import { dimensions } from './material-library'
import { materialChannel, materialChannels, type MaterialChannel } from './material-session'

type Props = { desk: MaterialDesk }
type Format = MaterialMap['format']
const channels = Object.keys(materialChannels) as MaterialChannel[]
const signature = (desk: MaterialDesk) => JSON.stringify([desk.state.digest, desk.inputs])
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const noMap = '베이크 결과에 채널 데이터가 없습니다.'

/** Keep all decoding and transfer rules on one path for individual map downloads. */
export function prepareMap(
  tile: MaterialTile,
  channel: MaterialChannel,
  format: Format,
  handedness: 1 | -1 = 1,
): MaterialMap {
  const { width, height } = tile
  if (channel === 'color')
    return {
      width,
      height,
      rgba: tile.planes[0],
      format,
      encoding: format === 'exr' ? 'linear' : 'srgb',
    }
  const rgba = new Float32Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const sample = restoreMaterial(tile, i, handedness)
    if (channel === 'normal')
      rgba.set(
        sample.normal.map((v) => 0.5 * v + 0.5),
        4 * i,
      )
    else
      rgba.fill(
        channel === 'relief' && format === 'exr' ? sample.heightM : sample[channel],
        4 * i,
        4 * i + 3,
      )
    rgba[i * 4 + 3] = 1
  }
  return { width, height, rgba, format, encoding: 'data' }
}

/** Only a lossless ordered subset can be sent to the native MaterialX writer. */
export function nativeMaterialX(from: Surface) {
  const nodes: MaterialXGraph['nodes'] = [],
    memo = new Map<Node, string>()
  function unsupported(node: Node): never {
    throw Error(
      'MaterialX 1.38에서 ' +
        node.op +
        ' 연산을 보존할 수 없습니다. 채널을 베이크하거나 원본 그래프를 내보내세요.',
    )
  }
  function append(node: Node): string {
    const found = memo.get(node)
    if (found) return found
    const name = 'input_' + memo.size
    memo.set(node, name)
    const [a, b, t] = node.args
    if (node.op === 'rgb' && node.literals)
      nodes.push({ op: 'constant', name, value: [node.literals[0], node.literals[1], node.literals[2]] })
    else if (node.op === 'constant' && node.literals)
      nodes.push({ op: 'constant', name, value: node.literals[0] })
    else if (node.op === 'field_multiply' || node.op === 'colorMultiply')
      nodes.push({ op: 'multiply', name, in1: append(a), in2: append(b) })
    else if (node.op === 'mix' || node.op === 'colorMix')
      nodes.push({ op: 'mix', name, bg: append(a), fg: append(b), mix: append(t) })
    else unsupported(node)
    return name
  }
  let root: Node = from
  while (root.op === 'occlude' && root.args[1].op === 'constant' && root.args[1].literals?.[0] === 1)
    root = root.args[0]
  if (root.op !== 'surface') unsupported(root)
  const [color, roughness, metallic, relief, slope] = root.args
  if (relief.op !== 'constant' || relief.literals?.[0] !== 0.5 || slope.op !== 'zero')
    unsupported(relief)
  const surface = {
    base_color: append(color),
    specular_roughness: append(roughness),
    metalness: append(metallic),
  }
  return writeMaterialX({ nodes, surface })
}

function unpack(report: MaterialToolReport): MaterialTile {
  const { width, height } = report.preview ?? report
  if (typeof width !== 'number' || typeof height !== 'number' || !report.planes) throw Error(noMap)
  return {
    width,
    height,
    x: 0,
    y: 0,
    planes: report.planes.map((p) => (p instanceof Float32Array ? p : Float32Array.from(p))),
  }
}

type Request = Partial<MaterialToolRequest> & Pick<MaterialToolRequest, 'action'>
type Job = (request: Request) => Promise<MaterialToolReport>
/** Separate worker per panel job. Changing the graph or host inputs invalidates the whole batch. */
function useJob(desk: MaterialDesk) {
  const token = signature(desk)
  const current = useRef<{ worker: Worker; reject?: () => void } | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  function stop() {
    const task = current.current
    if (task) {
      current.current = null
      task.worker.terminate()
      task.reject?.()
    }
  }
  useEffect(() => {
    setBusy(false)
    setError('')
    return stop
  }, [token, desk.reference])
  async function run(work: (request: Job) => Promise<void>) {
    stop()
    setError('')
    setBusy(true)
    let active: Worker | undefined
    try {
      const worker = new Worker(new URL('./material-worker.ts', import.meta.url), { type: 'module' })
      active = worker
      const task: { worker: Worker; reject?: () => void } = { worker }
      current.current = task
      const source = desk.graph.save(),
        finish = desk.state.finish,
        inputs = desk.inputs
      await work(
        (request) =>
          new Promise((resolve, reject) => {
            task.reject = () => reject(new DOMException('취소', 'AbortError'))
            worker.onerror = (event) => reject(Error(event.message || '작업자 시작 실패'))
            worker.onmessage = ({ data }) => {
              if (current.current !== task || signature(desk) !== token)
                return reject(new DOMException('취소', 'AbortError'))
              if (!data.result.ok)
                return reject(Error(data.result.error.message ?? data.result.error.code))
              if (data.final) resolve(data.result.value)
            }
            worker.postMessage({
              source,
              finish,
              inputs,
              call: [],
              resolution: 64,
              ...(desk.extentM && { extentM: desk.extentM }),
              ...request,
            })
          }),
      )
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(message(e))
    } finally {
      if (active === current.current?.worker) {
        stop()
        setBusy(false)
      }
    }
  }
  const notice = (
    <>
      {busy && (
        <button
          onClick={() => {
            stop()
            setBusy(false)
          }}
        >
          작업 취소
        </button>
      )}
      {error && (
        <p role="alert" className="mt-error">
          {error}
        </p>
      )}
    </>
  )
  return { busy, notice, run, setError, token }
}

const filename = (desk: MaterialDesk) => desk.state.finish.replace(/[^a-zA-Z0-9_.-]+/g, '_')
// The confirmation is tied to the exact graph, inputs, format and file selected
// at click time. No approval survives a change of output or a later edit.
function lossApproval(desk: MaterialDesk, format: string, resolution: number, output: string) {
  const { catalog, digest } = desk.state
  if (!catalog) return {}
  if (!catalog.extentM || !desk.state.valid)
    throw Error('치수와 최종 연결이 확정된 재료만 변환할 수 있습니다.')
  const plan = materialExportLoss(
    digest,
    format,
    resolution,
    desk.inputs,
    catalog.response ?? [],
    output,
  )
  const details = [
    output + ' · ' + digest.slice(0, 10),
    '편집 가능한 함수와 시드, 동적 입력 및 광학 반응을 고정합니다.',
    ...plan.losses,
  ]
  if (!window.confirm(details.join('\n') + '\n이 판의 변환을 승인하시겠습니까?'))
    throw new DOMException('취소', 'AbortError')
  return { acceptLoss: plan.approval, output }
}
function Bake({ desk }: Props) {
  const job = useJob(desk)
  const [resolution, resize] = useState(256)
  const [baked, setBaked] = useState<{ tile: MaterialTile; token: string; ms: number }>()
  const [format, change] = useState<Format>('png')
  const [channel, select] = useState<MaterialChannel>('color')
  const [handedness, normal] = useState<1 | -1>(1)
  const result = baked?.token === job.token ? baked : undefined
  const tile = result?.tile
  const small = useMemo(() => {
    if (!tile || tile.width <= 256) return tile
    // The square preview samples texel centres. The export always retains all original planes.
    const width = 256,
      step = tile.width / width,
      half = Math.floor(step / 2)
    const planes = tile.planes.map((plane) => {
      const reduced = new Float32Array(4 * width * width)
      for (let y = 0; y < width; y++)
        for (let x = 0; x < width; x++) {
          const start = 4 * ((y * step + half) * tile.width + x * step + half)
          reduced.set(plane.subarray(start, start + 4), 4 * (y * width + x))
        }
      return reduced
    })
    return { ...tile, width, height: width, planes }
  }, [tile])
  const preview = useMemo(() => {
    if (!small) return undefined
    const image = materialChannel({ tile: small, preview: picture(small) }, channel)
    if (channel === 'normal' && handedness === -1)
      return draw({ ...image, rgba: image.rgba.map((v, i) => (i % 4 === 1 ? 255 - v : v)) }).toDataURL()
    return draw(image).toDataURL()
  }, [small, channel, handedness])
  function save(c: MaterialChannel) {
    if (!tile) return
    try {
      const key =
        c === 'normal'
          ? c + (handedness === 1 ? '_gl' : '_dx')
          : c === 'relief' && format === 'exr'
            ? 'height_m'
            : c
      const output = filename(desk) + '_' + key + '.' + format
      lossApproval(desk, format, tile.width, output)
      const bytes = exportMaterialMap(prepareMap(tile, c, format, handedness))
      download(output, bytes)
      job.setError('')
    } catch (e) {
      job.setError(message(e))
    }
  }
  return (
    <>
      <div className="mt-row">
        <label>
          해상도{' '}
          <select value={resolution} onChange={(e) => resize(+e.target.value)}>
            {[64, 128, 256, 512, 1024, 2048].map((n) => (
              <option key={n} value={n}>
                {n} × {n}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={job.busy || !desk.state.valid || !desk.extentM}
          onClick={() =>
            job.run(async (request) => {
              const start = performance.now()
              const tile = unpack(await request({ action: 'bake', resolution }))
              setBaked({ token: job.token, tile, ms: performance.now() - start })
            })
          }
        >
          {job.busy ? '베이크 중…' : '7채널 베이크'}
        </button>
      </div>
      <p className="mt-sub">
        XY 평면 {dimensions(desk.extentM)} · 계산 버퍼{' '}
        {Math.round((resolution * resolution * 64) / 10485.76) / 100} MiB
      </p>
      {job.notice}
      {tile && result ? (
        <>
          <div className="mt-row">
            <label>
              파일 형식{' '}
              <select value={format} onChange={(e) => change(e.target.value as Format)}>
                {['png', 'exr', 'ktx2'].map((f) => (
                  <option key={f} value={f}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            <label>
              노멀{' '}
              <select value={handedness} onChange={(e) => normal(+e.target.value === 1 ? 1 : -1)}>
                <option value={1}>OpenGL +Y</option>
                <option value={-1}>DirectX −Y</option>
              </select>
            </label>
          </div>
          <img
            style={{ width: '100%', maxHeight: 248, objectFit: 'contain' }}
            src={preview}
            alt={materialChannels[channel]}
          />
          <p className="mt-sub">
            {tile.width} × {tile.height} · {(result.ms / 1000).toFixed(2)}초 ·{' '}
            {format === 'exr' ? '선형 RGB, 높이 m' : '바탕색 sRGB, 상대 높이 0–1'} · 노멀 0–1
          </p>
          <div className="mt-list">
            {channels.map((c) => (
              <div className="mt-row" key={c}>
                <button aria-pressed={c === channel} onClick={() => select(c)}>
                  {materialChannels[c]}
                </button>
                <button onClick={() => save(c)}>
                  {materialChannels[c]} .{format} 저장
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p>
          시작하면 바탕색, 노멀, 거칠기, 금속도, 환경광 차폐, 높이와 수분을 각각 살펴보고 저장할 수
          있습니다.
        </p>
      )}
    </>
  )
}

function Export({ desk }: Props) {
  const job = useJob(desk)
  const [vertex, setVertex] = useState<{ token: string; text: string }>()
  const name = filename(desk)
  function save(format: 'wgsl' | 'glsl' | 'yaml' | 'typescript' | 'glb') {
    job.run(async (request) => {
      const suffix = { wgsl: 'wgsl', glsl: 'frag.glsl', yaml: 'yaml', typescript: 'ts', glb: 'glb' }[
        format
      ]
      const output = name + '.' + suffix
      const permission =
        format === 'wgsl' || format === 'glsl' || format === 'glb'
          ? lossApproval(desk, format, format === 'glb' ? 256 : 64, output)
          : {}
      const response = await request({
        action: 'export',
        format,
        resolution: format === 'glb' ? 256 : 64,
        ...permission,
      })
      if (!response.bytes) throw Error('내보낼 파일이 없습니다.')
      download(output, response.bytes)
      if (typeof response.vertex === 'string') setVertex({ token: job.token, text: response.vertex })
    })
  }
  return (
    <>
      <div className="mt-card">
        <b>편집 가능한 선언</b>
        <p>함수 정의와 연결을 포함한 선언을 저장합니다.</p>
        <div className="mt-row">
          <button onClick={() => download(name + '.material.json', desk.graph.save())}>원본 JSON</button>
          <button disabled={!desk.state.valid || job.busy} onClick={() => save('yaml')}>
            YAML
          </button>
          <button disabled={!desk.state.valid || job.busy} onClick={() => save('typescript')}>
            TypeScript
          </button>
        </div>
      </div>
      <div className="mt-card">
        <b>셰이더와 교환 형식</b>
        <p>
          MaterialX는 상수, 곱셈, 혼합과 표준 표면의 색·거칠기·금속도를 지원합니다. 다른 연산이 있으면
          변환을 중단합니다.
        </p>
        <div className="mt-row">
          {desk.state.catalog && (
            <button
              disabled={!desk.extentM || !desk.state.valid || job.busy}
              onClick={() => save('glb')}
            >
              GLB 평면 시편 · 256²
            </button>
          )}
          <button disabled={!desk.state.valid || job.busy} onClick={() => save('wgsl')}>
            WGSL
          </button>
          <button disabled={!desk.state.valid || job.busy} onClick={() => save('glsl')}>
            GLSL 프래그먼트
          </button>
          {vertex?.token === job.token && (
            <button onClick={() => download(name + '.vert.glsl', vertex.text)}>GLSL 버텍스</button>
          )}
          <button
            disabled={!desk.state.valid}
            onClick={() => {
              try {
                const text = nativeMaterialX(desk.state.plan!.surface)
                lossApproval(desk, 'materialx', 64, name + '.mtlx')
                download(name + '.mtlx', text)
                job.setError('')
              } catch (e) {
                job.setError(message(e))
              }
            }}
          >
            MaterialX
          </button>
        </div>
      </div>
      {job.notice}
      <div className="mt-row">
        <button onClick={() => desk.open('bake')}>PNG · EXR · KTX2</button>
        <button onClick={() => desk.open('slots')}>할당한 메시 GLB</button>
      </div>
    </>
  )
}

const labels = {
  color: '바탕색 · sRGB / 선형 EXR',
  roughness: '거칠기',
  normal: '노멀',
  heightM: '높이',
  metallic: '금속도',
}
type MapName = keyof typeof labels
const mapNames = Object.keys(labels) as MapName[]
const aliases: Record<MapName, RegExp> = {
  color: /(?:^|[_ .-])(diff(?:use)?|albedo|colou?r|base[_ ]?colou?r)(?:$|[_ .-])/i,
  roughness: /(?:^|[_ .-])rough(?:ness)?(?:$|[_ .-])/i,
  normal: /(?:^|[_ .-])(?:nor(?:mal)?|nrm)(?:$|[_ .-])/i,
  heightM: /(?:^|[_ .-])(?:disp(?:lacement)?|height)(?:$|[_ .-])/i,
  metallic: /(?:^|[_ .-])(?:metal(?:lic|ness)?)(?:$|[_ .-])/i,
}
export function identifyReference(name: string) {
  return mapNames.find((k) => aliases[k].test(name))
}
type PixelData = Uint8ClampedArray | Float32Array
type Pixels = Partial<Record<MapName, PixelData>>
const isExr = (file?: File) => !!file && /\.exr$/i.test(file.name)
const readChannel = (data: PixelData, i: number) =>
  data instanceof Float32Array ? data[i] : data[i] / 255
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
export function referenceSamples(
  maps: Pixels,
  width: number,
  height: number,
  extentM: readonly [number, number],
  y: 1 | -1,
  spanM?: number,
  datumM = 0,
  resolutionM?: number,
  signedNormals = false,
): MaterialSampleSet {
  const n = width * height
  if (resolutionM !== undefined && (!Number.isFinite(resolutionM) || resolutionM < 0))
    throw Error('높이 정밀도는 양수여야 합니다.')
  if (!maps.color || !maps.roughness) throw Error('바탕색과 거칠기 두 파일이 모두 필요합니다.')
  for (const [key, data] of Object.entries(maps))
    if (data.length !== n * 4) throw Error(key + ' 채널의 해상도를 확인하세요.')
  if (maps.heightM && (!spanM || spanM <= 0))
    throw Error('높이 파일의 검정에서 흰색까지 실제 높이 차이를 입력하세요.')
  const gray = (data: PixelData) => Float32Array.from({ length: n }, (_, i) => readChannel(data, 4 * i))
  const source = maps.color
  const color = Float32Array.from({ length: n * 3 }, (_, i) => {
    const v = readChannel(source, 4 * Math.floor(i / 3) + (i % 3))
    return source instanceof Float32Array ? v : toLinear(v)
  })
  const normal = maps.normal && new Float32Array(n * 3)
  if (normal && maps.normal) {
    const data = maps.normal
    const component = (i: number) =>
      signedNormals ? readChannel(data, i) : readChannel(data, i) * 2 - 1
    for (let i = 0; i < n; i++) {
      const x = component(4 * i),
        v = component(4 * i + 1) * y,
        z = component(4 * i + 2)
      const length = Math.hypot(x, v, z)
      normal.set([x / length, v / length, z / length], 3 * i)
    }
  }
  const samples: MaterialSampleSet = {
    width,
    height,
    extentM,
    color,
    roughness: gray(maps.roughness),
    ...(normal && { normal }),
    ...(maps.metallic && { metallic: gray(maps.metallic) }),
    ...(maps.heightM && {
      heightM: gray(maps.heightM).map((x) => datumM + x * spanM!),
      ...(resolutionM && { resolutionM }),
    }),
  }
  return resampleMaterial(samples, width, height)
}

// EXRLoader returns bottom-up linear floats. Keep luminance and signed height in Float32
// all the way through area resampling, including negative data and sub-byte differences.
export async function decodeExr(buffer: ArrayBuffer, scalar: boolean) {
  const [{ EXRLoader }, { FloatType, RedFormat, RGBAFormat }] = await Promise.all([
    import('three/addons/loaders/EXRLoader.js'),
    import('three'),
  ])
  const { width, height, data } = new EXRLoader()
    .setDataType(FloatType)
    .setOutputFormat(scalar ? RedFormat : RGBAFormat)
    .parse(buffer)
  if (
    !width ||
    !height ||
    !(data instanceof Float32Array) ||
    data.length !== width * height * (scalar ? 1 : 4)
  )
    throw Error('EXR에서 선형 Y 또는 RGB 채널을 읽지 못했습니다.')
  return {
    width,
    height,
    pixels: (w: number, h: number) => {
      const result = new Float32Array(4 * w * h)
      const sx = width / w,
        sy = height / h
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const beginX = x * sx,
            beginY = y * sy,
            endX = Math.min((x + 1) * sx, width),
            endY = Math.min((y + 1) * sy, height)
          const out = 4 * (y * w + x)
          for (let j = Math.floor(beginY); j < endY; j++)
            for (let i = Math.floor(beginX); i < endX; i++) {
              const weight =
                ((Math.min(i + 1, endX) - Math.max(i, beginX)) *
                  (Math.min(j + 1, endY) - Math.max(j, beginY))) /
                (sx * sy)
              const index = (height - 1 - j) * width + i
              if (scalar) result[out] += weight * data[index]
              else for (let k = 0; k < 3; k++) result[out + k] += weight * data[4 * index + k]
            }
          result[out + 3] = 1
        }
      return result
    },
  }
}

export async function decodeReference(files: Partial<Record<MapName, File>>, limit: number) {
  const maps: Pixels = {}
  let width = 0,
    height = 0,
    aspect = 0
  function align(file: File, w: number, h: number) {
    const scale = Math.min(1, limit / Math.max(w, h))
    if (!width) {
      aspect = w / h
      width = Math.max(1, Math.round(w * scale))
      height = Math.max(1, Math.round(h * scale))
    }
    if (Math.abs(aspect - w / h) > 1e-5 || w < width || h < height)
      throw Error(
        file.name + '의 화면 비율이 다르거나 해상도가 너무 낮습니다. 더 작은 평가 해상도를 선택하세요.',
      )
  }
  for (const key of mapNames) {
    const file = files[key]
    if (!file) continue
    if (isExr(file)) {
      const image = await decodeExr(await file.arrayBuffer(), key !== 'normal' && key !== 'color')
      align(file, image.width, image.height)
      maps[key] = image.pixels(width, height)
      continue
    }
    const image = await createImageBitmap(file, {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    })
    try {
      align(file, image.width, image.height)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image, 0, 0, width, height)
      maps[key] = ctx.getImageData(0, 0, width, height).data
    } finally {
      image.close()
    }
  }
  return { maps, width, height }
}
const referenceNames = new WeakMap<MaterialSampleSet, string>()
/** Colour maps use display transfer only for inspection. Heights share a single physical range. */
function ReferenceViewer({
  reference,
  candidate,
}: {
  reference: MaterialSampleSet
  candidate?: MaterialSampleSet
}) {
  const [selected, select] = useState<MapName>('color')
  const [reveal, split] = useState(50)
  const channel = reference[selected] ? selected : 'color'
  const images = useMemo(() => {
    const samples = candidate ? [reference, candidate] : [reference]
    let min = Infinity,
      max = -Infinity
    if (channel === 'heightM')
      for (const sample of samples) {
        const heights = sample.heightM
        if (!heights) continue
        for (let i = 0; i < heights.length; i++) {
          min = Math.min(min, heights[i])
          max = Math.max(max, heights[i])
        }
      }
    const urls = samples.map((sample) => {
      const scale = Math.min(1, 320 / Math.max(sample.width, sample.height))
      const width = Math.max(1, Math.round(sample.width * scale)),
        height = Math.max(1, Math.round(sample.height * scale))
      const data = sample[channel]
      if (!data) return undefined
      const rgba: number[] = []
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i =
            Math.floor(((y + 0.5) * sample.height) / height) * sample.width +
            Math.floor(((x + 0.5) * sample.width) / width)
          for (let k = 0; k < 3; k++) {
            const v = channel === 'color' || channel === 'normal' ? data[i * 3 + k] : data[i]
            const display =
              channel === 'color'
                ? v <= 0.0031308
                  ? 12.92 * v
                  : 1.055 * v ** (1 / 2.4) - 0.055
                : channel === 'normal'
                  ? 0.5 * v + 0.5
                  : channel === 'heightM'
                    ? max === min
                      ? 0.5
                      : (v - min) / (max - min)
                    : v
            rgba.push(Math.round(display * 255))
          }
          rgba.push(255)
        }
      return draw({ width, height, rgba }).toDataURL()
    })
    return { urls, min, max }
  }, [reference, candidate, channel])
  const [before, after] = images.urls
  return (
    <div className="mt-list">
      <label>
        표시 채널{' '}
        <select value={channel} onChange={(e) => select(e.target.value as MapName)}>
          {mapNames
            .filter((k) => reference[k])
            .map((k) => (
              <option value={k} key={k}>
                {labels[k]}
              </option>
            ))}
        </select>
      </label>
      <div style={{ position: 'relative', width: '100%', maxWidth: 320 }}>
        <img
          style={{ display: 'block', width: '100%' }}
          alt={'참조 · ' + labels[channel]}
          src={before}
        />
        {after && (
          <img
            alt={'현재 결과 · ' + labels[channel]}
            src={after}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              clipPath: 'inset(0 0 0 ' + reveal + '%)',
            }}
          />
        )}
      </div>
      {after && (
        <div className="mt-row">
          <span>참조</span>
          <input
            aria-label="참조와 결과 분할"
            type="range"
            min="0"
            max="100"
            value={reveal}
            onChange={(e) => split(+e.target.value)}
          />
          <span>현재 결과</span>
        </div>
      )}
      {channel === 'heightM' && (
        <small>
          높이 범위 {(images.min * 1000).toPrecision(4)} ~ {(images.max * 1000).toPrecision(4)} mm
        </small>
      )}
    </div>
  )
}

function Reference({ desk }: Props) {
  const [files, setFiles] = useState<Partial<Record<MapName, File>>>({})
  const [w, setWidth] = useState<number>(desk.extentM?.[0] ?? 0),
    [h, setHeight] = useState<number>(desk.extentM?.[1] ?? 0)
  const [resolution, size] = useState(256),
    [sign, direction] = useState<1 | -1>(1)
  const [signed, setSigned] = useState(false),
    [physical, setPhysical] = useState(false)
  const meters = physical && isExr(files.heightM)
  const [span, setSpan] = useState(''),
    [datum, setDatum] = useState('0'),
    [precision, setPrecision] = useState('')
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  function set(samples: MaterialSampleSet, title: string) {
    referenceNames.set(samples, title)
    desk.reference = samples
    desk.refresh()
  }
  async function load() {
    try {
      wait(true)
      fail('')
      const { maps, width, height } = await decodeReference(files, resolution)
      const samples = referenceSamples(
        maps,
        width,
        height,
        [w, h],
        sign,
        meters ? 1 : Number(span) / 1000,
        meters ? 0 : Number(datum) / 1000,
        Number(precision) / 1000,
        signed && isExr(files.normal),
      )
      set(samples, files.color!.name)
    } catch (e) {
      fail(message(e))
    } finally {
      wait(false)
    }
  }
  const ref = desk.reference
  const current = desk.current
  return (
    <div className="mt-list">
      <p>
        Poly Haven 등에서 내려받은 같은 영역의 EXR, PNG, JPEG 또는 WebP 맵을 선택하세요. 바탕색과
        거칠기는 필수입니다. 비교에만 사용하며 그래프에는 포함하지 않습니다.
      </p>
      <label className="mt-card">
        파일 이름으로 채널 맞추기
        <input
          type="file"
          accept=".exr,image/png,image/jpeg,image/webp"
          multiple
          onChange={(e) => {
            const found: Partial<Record<MapName, File>> = {},
              unknown: string[] = []
            for (const file of Array.from(e.target.files ?? [])) {
              const key = identifyReference(file.name)
              if (!key) {
                unknown.push(file.name)
                continue
              }
              if (key === 'normal') direction(/[_ .-]dx[_ .-]/i.test(file.name) ? -1 : 1)
              found[key] = file
            }
            setFiles(found)
            fail(unknown.length ? '수동으로 지정할 파일 · ' + unknown.join(', ') : '')
          }}
        />
      </label>
      {mapNames.map((key) => (
        <div className="mt-card" key={key}>
          <label>
            {labels[key]}
            <input
              type="file"
              key={files[key]?.name ?? 'empty'}
              accept=".exr,image/png,image/jpeg,image/webp"
              onChange={(e) => setFiles({ ...files, [key]: e.target.files?.[0] })}
            />
          </label>
          {files[key] && (
            <div className="mt-row">
              <small>{files[key]?.name}</small>
              <button onClick={() => setFiles({ ...files, [key]: undefined })}>제외</button>
            </div>
          )}
        </div>
      ))}
      <div className="mt-row">
        <label>
          가로 m{' '}
          <input
            type="number"
            min="0.001"
            step="0.1"
            value={w}
            onChange={(e) => setWidth(+e.target.value)}
          />
        </label>
        <label>
          세로 m{' '}
          <input
            type="number"
            min="0.001"
            step="0.1"
            value={h}
            onChange={(e) => setHeight(+e.target.value)}
          />
        </label>
      </div>
      <div className="mt-row">
        <label>
          긴 변 상한{' '}
          <select value={resolution} onChange={(e) => size(+e.target.value)}>
            {[64, 128, 256, 512, 1024].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        {files.normal && (
          <label>
            노멀{' '}
            <select value={sign} onChange={(e) => direction(+e.target.value === 1 ? 1 : -1)}>
              <option value={1}>OpenGL +Y</option>
              <option value={-1}>DirectX −Y</option>
            </select>
          </label>
        )}
      </div>
      {isExr(files.normal) && (
        <label>
          <input type="checkbox" checked={signed} onChange={(e) => setSigned(e.target.checked)} /> EXR
          노멀에 −1에서 1 사이의 부호 있는 벡터 사용
        </label>
      )}
      {isExr(files.heightM) && (
        <label>
          <input type="checkbox" checked={physical} onChange={(e) => setPhysical(e.target.checked)} />{' '}
          EXR 높이의 단위가 이미 m임
        </label>
      )}
      {files.heightM && (
        <div className="mt-card">
          {!meters && (
            <>
              {' '}
              <label>
                검정–흰색 높이 차 mm{' '}
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={span}
                  onChange={(e) => setSpan(e.target.value)}
                />
              </label>
              <label>
                검정의 기준 높이 mm{' '}
                <input
                  type="number"
                  step="any"
                  value={datum}
                  onChange={(e) => setDatum(e.target.value)}
                />
              </label>
            </>
          )}{' '}
          <label>
            검증된 측정 정밀도 mm{' '}
            <input
              type="number"
              min="0"
              step="any"
              value={precision}
              placeholder="모르면 비워 두세요"
              onChange={(e) => setPrecision(e.target.value)}
            />
          </label>
        </div>
      )}
      <p className="mt-sub">
        EXR은 선형 Y 또는 RGB 데이터를 32비트 부동소수점으로 유지합니다. 다른 형식은 8비트로 읽고
        바탕색만 sRGB에서 선형으로 바꿉니다. 단일 데이터는 Y 또는 빨강 채널을 사용합니다.
      </p>
      <div className="mt-row">
        <button disabled={busy || !files.color || !files.roughness} onClick={load}>
          {busy ? '읽는 중…' : '참조로 등록'}
        </button>
        <button
          disabled={!current || !desk.extentM || desk.busy || current.digest !== desk.state.digest}
          onClick={() => {
            if (current && desk.extentM)
              set(materialSamples(current.tile, desk.extentM), '현재 베이크의 복사본')
          }}
        >
          현재 결과를 기준으로
        </button>
      </div>
      {error && (
        <p className="mt-error" role="alert">
          {error}
        </p>
      )}
      {ref && (
        <div className="mt-card">
          <b>{referenceNames.get(ref)}</b>
          <ReferenceViewer reference={ref} />
          <p>
            {ref.width} × {ref.height} · {ref.extentM.join(' × ')} m
          </p>
          <div className="mt-row">
            <button onClick={() => desk.open('quality')}>품질 비교</button>
            <button onClick={() => desk.open('search')}>역설계</button>
            <button
              onClick={() => {
                desk.reference = undefined
                desk.refresh()
              }}
            >
              기준 해제
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Scores({ report }: { report: MaterialComparison }) {
  const axes = ['외관', '주파수', '색상', '구조', '높낮이', '거칠기', '조명']
  const status = {
    pass: '통과',
    fail: '기준 미달',
    incomplete: '자료 부족',
    invalid: '유효하지 않은 비교',
  }
  return (
    <div className="mt-list">
      <b>
        EMSS {report.emss?.toFixed(2) ?? '—'} · {status[report.status]}
      </b>
      {axes.map((item, i) => (
        <div className="mt-row" key={item}>
          <span>{item}</span>
          <meter value={report.scores[i] ?? 0} max={100} />
          <span>{report.scores[i]?.toFixed(2) ?? '미측정'}</span>
        </div>
      ))}
      {report.reasons.length > 0 && <p className="mt-sub">{report.reasons.join(' · ')}</p>}
      <details>
        <summary>채널별 측정값</summary>
        {Object.entries(report.diagnostics).map(([k, v]) => (
          <div className="mt-row" key={k}>
            <small>{k}</small>
            <span>{v?.toPrecision(5)}</span>
          </div>
        ))}
      </details>
    </div>
  )
}
function ReferenceSummary({ desk }: Props) {
  const ref = desk.reference
  return (
    <div className="mt-card">
      {ref ? (
        <>
          <b>{referenceNames.get(ref) ?? '참조 맵'}</b>
          <p className="mt-sub">
            {ref.width} × {ref.height} · {ref.extentM.join(' × ')} m
          </p>
        </>
      ) : (
        <p>먼저 외부 맵 또는 현재 결과를 기준으로 등록하세요.</p>
      )}
      <button onClick={() => desk.open('reference')}>{ref ? '참조 변경' : '참조 선택'}</button>
    </div>
  )
}
function Quality({ desk }: Props) {
  const job = useJob(desk),
    reference = desk.reference
  const [match, record] = useState<{
    reference: MaterialSampleSet
    token: string
    report: MaterialComparison
    candidate: MaterialSampleSet
  }>()
  const grade =
    match && match.token === job.token && match.reference === reference ? match.report : undefined
  return (
    <div className="mt-list">
      <ReferenceSummary desk={desk} />
      <p>
        같은 물리 영역을 베이크해 두 자료가 공통으로 가진 해상도에서 측정합니다. 독립 조명 캡처 등 누락된
        항목은 점수로 환산하지 않습니다.
      </p>
      <div className="mt-row">
        <button
          disabled={!reference || job.busy || !desk.state.valid}
          onClick={() =>
            job.run(async (request) => {
              if (!reference) return
              const resolution = Math.min(256, Math.max(reference.width, reference.height))
              const tile = unpack(await request({ action: 'bake', resolution, reference }))
              const candidate = materialSamples(tile, reference.extentM)
              record({
                candidate,
                token: job.token,
                reference,
                report: compareMaterial(reference, candidate),
              })
            })
          }
        >
          {job.busy ? '비교 중…' : '품질 측정'}
        </button>
        {grade && (
          <button onClick={() => download(filename(desk) + '.quality.json', grade)}>측정값 저장</button>
        )}
      </div>
      {job.notice}
      {grade && (
        <>
          <ReferenceViewer reference={match!.reference} candidate={match!.candidate} />
          <Scores report={grade} />
        </>
      )}
      <button onClick={() => desk.open('search')}>파라미터 탐색</button>
    </div>
  )
}

type Candidate = {
  title: string
  preview: string
  command: MaterialGraphCommand
  cost: number
  report?: MaterialComparison
}
type Sweep = {
  key: string
  as: string
  input: string
  value: number
  min: number
  max: number
  integer: boolean
}
type SearchResult = Awaited<ReturnType<typeof searchMaterials>>
function axesFor(desk: MaterialDesk) {
  const axes: Sweep[] = []
  for (const call of desk.state.calls) {
    const as = call.options.as
    for (const input of desk.entry(call.use)?.inputs ?? []) {
      const v = call.options[input.id] ?? input.default
      if (typeof v !== 'number') continue
      const alternatives = Array.isArray(input.schema.anyOf) ? input.schema.anyOf : undefined
      const schema =
        alternatives?.find((s) => s.type === 'number' || s.type === 'integer') ?? input.schema
      const integer = schema.type === 'integer'
      const delta = integer ? 4 : Math.abs(v) * 0.6 || 0.5
      const min = Math.max(
        schema.minimum ??
          (typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum + 1e-5 : -Infinity),
        v - delta,
      )
      const max = Math.min(schema.maximum ?? Infinity, v + delta)
      if (min < max)
        axes.push({
          key: JSON.stringify([as, input.id]),
          as,
          input: input.id,
          value: v,
          min,
          max,
          integer,
        })
    }
  }
  return axes
}
function Search({ desk }: Props) {
  const job = useJob(desk)
  const axes = axesFor(desk),
    reference = desk.reference
  const [key, select] = useState('')
  const axis =
    axes.find((a) => a.key === key) ?? axes.find((a) => a.as === desk.call?.options.as) ?? axes[0]
  const [count, steps] = useState(5)
  const [range, bounds] = useState<{ key: string; min: number; max: number }>()
  const [candidates, show] = useState<Candidate[]>([])
  const [meta, record] = useState<{
    digest: string
    token: string
    ref?: MaterialSampleSet
    summary?: string
  }>()
  const min = range && range.key === axis?.key ? range.min : axis?.min
  const max = range && range.key === axis?.key ? range.max : axis?.max
  const current = meta && meta.token === job.token && meta.ref === reference
  function explore(inverse: boolean) {
    job.run(async (request) => {
      const { digest } = desk.state
      show([])
      record({ digest, token: job.token, ref: reference })
      const resolution = 48
      const target =
        reference &&
        resampleMaterial(
          reference,
          Math.min(resolution, reference.width),
          Math.min(resolution, reference.height),
        )
      async function candidate(title: string, command: MaterialGraphCommand) {
        const result = desk.graph.propose(command, digest)
        if (!result.ok) throw Error(result.error.message ?? result.error.code)
        if (!result.value.valid)
          throw Error(result.value.issues[0]?.message ?? '유효한 후보가 아닙니다.')
        const { source, finish, definitions, plan } = result.value
        const tile = unpack(
          await request({ action: 'bake', source, finish, definitions, resolution, reference: target }),
        )
        const preview = draw(picture(tile)).toDataURL()
        const report = target && compareMaterial(target, materialSamples(tile, target.extentM))
        show((list) => [...list, { title, command, preview, report, cost: plan!.steps.length }])
      }
      if (inverse && target) {
        const response = await request({ action: 'optimize', reference: target, resolution })
        const search = response.search as SearchResult
        record({
          digest,
          token: job.token,
          ref: reference,
          summary:
            search.evaluations +
            '개 후보 평가 · ' +
            (search.selected ? '통과한 후보' : '자료가 제한된 잠정 후보'),
        })
        const first = search.selected ?? search.bestProxy
        if (!first || !response.proposal) throw Error('현재 참조 맵으로 비교할 수 있는 후보가 없습니다.')
        await candidate(
          first.structure +
            ' · ' +
            Object.entries(first.values)
              .map(([k, v]) => k + ' ' + v.toPrecision(3))
              .join(' · '),
          { op: 'load', source: response.proposal, finish: desk.state.finish },
        )
      } else if (axis) {
        if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max)
          throw Error('탐색 구간의 최솟값과 최댓값을 확인하세요.')
        const values = Array.from({ length: count }, (_, i) => min + ((max - min) * i) / (count - 1))
        for (const v of new Set(
          values.map((n) => (axis.integer ? Math.round(n) : Number(n.toPrecision(6)))),
        )) {
          await candidate(axis.as + '.' + axis.input + ' = ' + v, {
            op: 'set',
            as: axis.as,
            input: axis.input,
            value: v,
          })
        }
      }
    })
  }
  return (
    <div className="mt-list">
      <p>한 속성만 바꿔 여러 결과를 비교합니다. 후보를 적용할 때까지 원본은 유지됩니다.</p>
      {axis ? (
        <div className="mt-card">
          <label>
            변경할 속성{' '}
            <select
              value={axis.key}
              onChange={(e) => {
                select(e.target.value)
                bounds(undefined)
              }}
            >
              {axes.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.as}.{a.input} · {a.value}
                </option>
              ))}
            </select>
          </label>
          <div className="mt-row">
            <label>
              최소{' '}
              <input
                type="number"
                step={axis.integer ? 1 : 'any'}
                value={min}
                onChange={(e) => bounds({ key: axis.key, min: +e.target.value, max })}
              />
            </label>
            <label>
              최대{' '}
              <input
                type="number"
                step={axis.integer ? 1 : 'any'}
                value={max}
                onChange={(e) => bounds({ key: axis.key, min, max: +e.target.value })}
              />
            </label>
            <label>
              개수{' '}
              <select value={count} onChange={(e) => steps(+e.target.value)}>
                {[3, 5, 9].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <button
            disabled={job.busy || !desk.state.valid || !desk.extentM}
            onClick={() => explore(false)}
          >
            후보 만들기
          </button>
        </div>
      ) : (
        <small>수치 속성이 있는 함수를 추가하세요.</small>
      )}
      <ReferenceSummary desk={desk} />
      <button disabled={job.busy || !desk.state.valid || !reference} onClick={() => explore(true)}>
        참조에서 구조와 파라미터 찾기
      </button>
      <small>
        48 × 48 베이크를 비교합니다. 역설계는 색 보정과 박리 또는 모래 결정 조합을 탐색합니다. 점수가
        불완전한 결과는 잠정 후보입니다.
      </small>
      {job.notice}
      {current && (
        <>
          {meta.summary && <p>{meta.summary}</p>}
          {candidates.map((item, i) => (
            <div key={i} className="mt-card">
              <div className="mt-row">
                <img width={84} height={84} src={item.preview} alt={item.title} />
                <div>
                  <b>{item.title}</b>
                  <p className="mt-sub">{item.cost}개 연산</p>
                  <button disabled={job.busy} onClick={() => desk.apply(item.command, meta.digest)}>
                    후보 적용
                  </button>
                </div>
              </div>
              {item.report && (
                <details>
                  <summary>
                    색 분포 오차 {item.report.diagnostics.colorQ?.toPrecision(3) ?? '—'} · 거칠기 오차{' '}
                    {item.report.diagnostics.roughnessQ?.toPrecision(3) ?? '—'}
                  </summary>
                  <Scores report={item.report} />
                </details>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

export default function MaterialExchange({ desk, mode, id }: Props & { mode: string; id: string }) {
  const Panel =
    mode === 'bake'
      ? Bake
      : mode === 'export'
        ? Export
        : mode === 'reference'
          ? Reference
          : mode === 'quality'
            ? Quality
            : Search
  return <Panel key={mode === 'reference' ? id + JSON.stringify(desk.extentM) : id} desk={desk} />
}
