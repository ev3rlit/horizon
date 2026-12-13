import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { walkBudget } from './frame-budget.mjs'

const output =
  process.env.OUT ??
  (process.argv.includes('--ranges') ? 'artifacts/ranges-profile' : 'artifacts/profile')
const { system, options, device, initMs, results } = JSON.parse(
  await readFile(join(output, 'results.json'), 'utf8'),
)
const ms = (value) => (value == null ? '미측정' : value.toFixed(2))
const summaries = {
  base: '기준',
  half: '가로·세로 ½ (최소 40%)',
  draft: '해상도 50%',
  native: '해상도 100%',
  'volume-on': '체적 구름 켬',
  'cover-off': '근거리 풀 생략',
  'rocks-full': '바위 상세 형상',
  'volume-off': '체적 구름 끔',
  'air-off': '안개 끔',
  'shadows-off': '그림자 끔',
  'instances-half': '고정 인스턴스 ½',
  'contact-off': '근접 그림자 끔',
  'shore-off': '물가 전이 생략',
  'reflection-off': '수면 반사 끔',
  'bloom-off': '블룸 끔',
  'cells-192': '지형 192칸',
}
const rows = [
  '# Astra Engine ' + system.version + ' · ' + device.api + ' 프로파일',
  '',
  (system.revision ? system.revision + ' · ' : '') +
    system.os +
    ' · ' +
    system.cpu +
    ' · ' +
    system.cores +
    ' CPU · Chromium ' +
    system.browser +
    ' · ' +
    system.power,
  '',
  device.name +
    (device.reversedDepth ? ' · Reversed Z' : ' · 표준 Z') +
    ' · MSAA ' +
    (device.samples || 1) +
    '× · 기기 초기화 ' +
    ms(initMs) +
    'ms',
  '',
  device.software || device.fallback
    ? '**소프트웨어 또는 대체 어댑터의 실행 결과입니다. 실기 프레임 예산 판정에서 제외합니다.**'
    : '하드웨어 및 전원 상태가 비교 대상과 같은지 확인하세요.',
  '',
  '내부 기준 ' +
    options.width +
    '×' +
    options.height +
    '에서 ' +
    options.warmup +
    '프레임 예열 후 #' +
    options.first +
    '부터 ' +
    options.stride +
    '프레임 간격으로 ' +
    options.frames +
    '개를 측정했습니다. 단위는 ms입니다. 평균 FPS는 1,000을 평균 프레임 시간으로 나눈 값입니다. GPU 시간은 별도 쿼리의 중앙값입니다.',
]
for (const id of options.ids) {
  const group = results.filter((r) => r.id === id)
  const base = group.find((r) => r.variant === 'base')
  if (!group.length) continue
  const w = base ?? group[0]
  rows.push(
    '',
    '## ' + id + ' · seed ' + w.seed,
    '',
    '지형 ' +
      w.render.terrainCells +
      '칸 · 블룸 ' +
      w.render.bloom +
      ' · 노출 ' +
      w.render.exposure +
      ' · 부재 ' +
      w.density.sections +
      ' · 바위 ' +
      w.density.rocks +
      (w.density.plants ? ' · 고정 군락 ' + w.density.plants + '포기' : '') +
      (w.groundCover ? ' · 근거리 들풀 ' + w.groundCover.density + '포기/m²' : ''),
    '',
    '| 조건 | 내부 해상도 | p50 | p95 | p50 증감 | 평균 FPS | CPU p50 | GPU p50 | GPU 표본 |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  )
  for (const r of group) {
    const { frame, cpu, gpu, fps } = r.summary
    const change =
      base && r !== base ? (100 * (frame.p50 / base.summary.frame.p50 - 1)).toFixed(1) + '%' : '—'
    rows.push(
      '| ' +
        [
          r === base
            ? '기준'
            : r.variant === 'base'
              ? '기준 재측정'
              : (summaries[r.variant] ?? r.variant),
          r.width + '×' + r.height,
          ms(frame.p50),
          ms(frame.p95),
          change,
          fps.toFixed(2),
          ms(cpu.p50),
          ms(gpu?.p50),
          r.gpu.length,
        ].join(' | ') +
        ' |',
    )
  }
  if (base)
    rows.push(
      '',
      '기준 월드 생성 ' +
        ms(base.compileMs) +
        'ms, 로드 시작부터 첫 제출 ' +
        ms(base.submitted) +
        'ms, 첫 PNG 읽기까지 ' +
        ms(base.firstPng) +
        'ms입니다. 마지막 제출은 ' +
        base.stats.calls +
        '회 드로우콜, 삼각형 ' +
        base.stats.triangles +
        '개입니다.',
    )
}
if (process.argv.includes('--ranges')) rows.push(...walkBudget({ device, system, options, results }))
rows.push(
  '',
  '한 번에 한 프레임만 제출하고 다음 RAF와 GPU 완료를 모두 기다렸습니다. 프레임 시간에는 동기화 비용이 들어갑니다. 최초 계측 이후 장치와 브라우저 캐시가 따뜻해질 수 있습니다. 변경 항목 간 효과를 더해 예상 속도를 계산할 수 없습니다.',
  '',
)
const summary = rows.join('\n')
await writeFile(join(output, 'summary.ko.md'), summary)
console.log(summary)
