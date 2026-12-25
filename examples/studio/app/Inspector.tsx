import { debugViews, type DebugView } from '../../../src/three/debug-pipeline'
import type { ReactNode } from 'react'
import { Numeric } from './Numeric'
export { Numeric } from './Numeric'
import {
  Aperture,
  Bookmark,
  BookmarkPlus,
  Boxes,
  Camera,
  DiamondPlus,
  Mountain,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  Wind,
  Waves,
  X,
} from 'lucide-react'
import type { World } from '../../../packages/engine/src/world'
import { limits, type Range } from '../../../packages/engine/src/limits'
import { qualityMode } from '../../../packages/engine/src/policy'
import { timecode } from '../../../packages/engine/src/shot'
import {
  defaultLayers,
  defaultMist,
  defaultCloudBase,
  defaultCurrent,
  defaultWaterExtinction,
} from '../../../packages/engine/src/time'
import type { Studio } from './controller'
import { shortcut } from '../host/platform'
import { romsdalenScans } from '../host/geology'
import { CompositionPanel } from './CompositionPanel'

function Slider({
  name,
  value,
  range,
  unit = '',
  set,
}: {
  name: string
  value: number
  range: Range
  unit?: string
  set: (v: number) => void
}) {
  const { min, max, step } = range
  return (
    <label className="slider">
      <span>{name}</span>
      <output>
        {Number(value.toFixed(step < 0.01 ? 3 : 2))}
        {unit}
      </output>
      <input
        type="range"
        aria-label={name}
        {...{ min, max, step, value }}
        style={{ '--progress': ((value - min) * 100) / (max - min) + '%' } as React.CSSProperties}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  )
}

function Passes({ s }: { s: Studio }) {
  const w = s.document!
  const passes = w.render.passes
  type Pass = keyof NonNullable<World['render']['passes']>
  const optIn: Pass[] = [
    'terrainCulling',
    'waterRefraction',
    'riverFlow',
    'rockBRDF',
    'layeredMaterials',
    'gravelRelief',
    'compactAlpine',
    'rockFissures',
    'cloudDetail',
    'grassColonies',
    'cloudOcclusion',
    'alpineClay',
  ]
  const row = (key: Pass, name: string, disabled = false) => (
    <label className="pass">
      {name}
      <input
        type="checkbox"
        aria-label={name}
        checked={!disabled && (passes?.[key] ?? !optIn.includes(key))}
        disabled={disabled}
        onChange={(event) => {
          const enabled = event.currentTarget.checked
          s.change((world) => {
            world.render.passes = { ...world.render.passes, [key]: enabled }
          })
        }}
      />
    </label>
  )
  return (
    <section>
      <details className="passes">
        <summary>렌더 패스</summary>
        {w.terrain.elevation?.sampling === 'adaptive' &&
          row('terrainCulling', '시야 밖 지형 제외 · 실험')}
        {w.terrain.elevation && row('volume', '입체 구름과 구름 그림자')}
        {w.terrain.elevation?.alpine && (
          <>
            {row('cloudDetail', '산악 구름 세부 묘사', passes?.volume === false)}
            {row('cloudOcclusion', '구름 두께에 따른 그림자', passes?.volume === false)}
            {row('rockFissures', '암벽의 절리와 너덜')}
            {row('compactAlpine', '고산 표면 맵 512px')}
            {row('alpineClay', '지형과 바위 · 무채색 무광')}
          </>
        )}
        {row('atmosphere', '고도와 거리 안개')}
        {w.terrain.elevation &&
          row(
            'mistCulling',
            '안개층 밖 계산 생략',
            passes?.volume === false || passes?.atmosphere === false,
          )}
        {row('shadows', '태양 그림자')}
        {!!w.rocks?.length && row('contactShadows', '바위 근접 그림자', passes?.shadows === false)}
        {w.terrain.elevation?.alpine && row('layeredMaterials', '다층 PBR 지표')}
        {w.terrain.elevation?.alpine && row('gravelRelief', '근접 자갈 변위', !passes?.layeredMaterials)}
        {w.terrain.elevation?.alpine && !!w.rocks?.length && row('rockBRDF', '바위 · 젖음과 GGX 반사')}
        {w.terrain.elevation?.alpine && !!w.rocks?.length && (
          <label className="pass">
            바위 · 화면 크기별 정밀도
            <input
              type="checkbox"
              checked={w.render.rockPixelError !== undefined}
              onChange={(event) => {
                const enabled = event.currentTarget.checked
                s.change((next) => {
                  if (enabled) next.render.rockPixelError = 1.4
                  else {
                    delete next.render.rockPixelError
                    delete next.render.virtualGeometry
                  }
                })
              }}
            />
          </label>
        )}
        {w.render.rockPixelError !== undefined && !!w.rocks?.length && (
          <>
            <label className="pass">
              가상화 지오메트리 · 바위
              <input
                type="checkbox"
                checked={!!w.render.virtualGeometry}
                onChange={(event) => {
                  const on = event.currentTarget.checked
                  s.change((next) => {
                    if (on)
                      next.render.virtualGeometry = {
                        pages: 256,
                        reads: 12,
                        raster: 'hardware',
                        occlusion: true,
                        debug: false,
                      }
                    else delete next.render.virtualGeometry
                  })
                }}
              />
            </label>
            {w.render.virtualGeometry && (
              <>
                <label className="pass">
                  래스터 방식
                  <select
                    value={w.render.virtualGeometry.raster}
                    onChange={(event) => {
                      const value = event.currentTarget.value
                      if (
                        value === 'hardware' ||
                        value === 'hybrid' ||
                        value === 'standard' ||
                        value === 'direct'
                      )
                        s.change((next) => {
                          next.render.virtualGeometry!.raster = value
                        })
                    }}
                  >
                    <option value="standard">일반</option>
                    <option value="hardware">GPU 메시릿</option>
                    <option value="hybrid">혼합 · 실험</option>
                    <option value="direct">GPU DAG · 실험</option>
                  </select>
                </label>
                <label className="pass">
                  산악 지형 · 페이지 스트리밍
                  <input
                    type="checkbox"
                    checked={!!w.render.virtualGeometry.terrain}
                    onChange={(event) => {
                      const value = event.currentTarget.checked
                      s.change((next) => {
                        const vg = next.render.virtualGeometry!
                        if (value) vg.terrain = { pages: 512, uploads: 32, pixelError: 1 }
                        else delete vg.terrain
                      })
                    }}
                  />
                </label>
                <label className="pass">
                  근접 바위 · 미세 변위
                  <input
                    type="checkbox"
                    checked={!!w.render.virtualGeometry.micro}
                    onChange={(event) => {
                      const value = event.currentTarget.checked
                      s.change((next) => {
                        const vg = next.render.virtualGeometry!
                        if (value)
                          vg.micro = { rocks: 5, triangles: 512000, pixelError: 1.35, amplitude: 0.009 }
                        else delete vg.micro
                      })
                    }}
                  />
                </label>
                {w.terrain.elevation?.id === 'romsdalen' && (
                  <label className="pass">
                    실사 절벽과 강둑 · 283만 면
                    <input
                      type="checkbox"
                      checked={!!w.render.virtualGeometry.scans}
                      onChange={(event) => {
                        const value = event.currentTarget.checked
                        s.change((next) => {
                          const vg = next.render.virtualGeometry!
                          if (value) {
                            vg.scans = romsdalenScans()
                            vg.raster = 'direct'
                          } else delete vg.scans
                        })
                      }}
                    />
                  </label>
                )}
                {w.render.virtualGeometry.raster !== 'standard' &&
                  ((s.renderer.device.reversedDepth && w.render.virtualGeometry.raster !== 'direct') ||
                  !s.renderer.device.compute ? (
                    <small>현재 일반 경로 사용 · GPU 메시릿은 WebGPU 표준 깊이에서 지원합니다.</small>
                  ) : (
                    <>
                      {w.render.virtualGeometry.raster !== 'direct' && (
                        <label className="pass">
                          Hi-Z 차폐 제거
                          <input
                            type="checkbox"
                            checked={w.render.virtualGeometry.occlusion}
                            onChange={(event) => {
                              const value = event.currentTarget.checked
                              s.change((next) => {
                                next.render.virtualGeometry!.occlusion = value
                              })
                            }}
                          />
                        </label>
                      )}
                      <label className="pass">
                        클러스터 색상
                        <input
                          type="checkbox"
                          checked={w.render.virtualGeometry.debug}
                          onChange={(event) => {
                            const value = event.currentTarget.checked
                            s.change((next) => {
                              next.render.virtualGeometry!.debug = value
                            })
                          }}
                        />
                      </label>
                    </>
                  ))}
              </>
            )}
          </>
        )}
        {w.water && row('reflections', '수면 반사')}
        {w.terrain.elevation?.alpine &&
          w.water?.shoreDepth !== undefined &&
          row('waterRefraction', '강물 · 수심과 굴절')}
        {w.terrain.elevation?.alpine?.bench?.course &&
          w.water?.shoreDepth !== undefined &&
          row('riverFlow', '강물 · 수심과 바위에 따른 흐름')}
        {w.terrain.elevation?.alpine && (
          <>
            {w.terrain.elevation.alpine.turfDepth !== undefined && (
              <>
                {row('turfRelief', '이끼 · 입체 표면')}
                {row('turfFibres', '이끼 · 끝순과 섬유층')}
                {row('turfTrace', '이끼 · 표면 교차 추적', passes?.turfFibres === false)}
                {row(
                  'turfShoots',
                  '이끼 · 접사 미세 지형',
                  passes?.turfFibres === false || passes?.turfTrace === false,
                )}
                {row('grassColonies', '초지 · 포기 번식과 밑풀', passes?.grassBlades === false)}
                {passes?.grassColonies && passes.grassBlades !== false && (
                  <>
                    {row('grassFolds', '초지 · 잎의 접힘', passes.grassCurves === false)}
                    {row('grassTransmission', '초지 · 잎과 군락의 빛 투과')}
                    {row('grassDry', '초지 · 마른 잎', passes.grassCurves === false)}
                    {row('grassLitter', '초지 · 쓰러진 잎', passes.grassCurves === false)}
                  </>
                )}
                {row('grassCurves', '초지 · 잎의 근접 곡률', passes?.grassBlades === false)}
                {row('turfCompute', '초지 · 포기별 생육 계산 공유 (WebGPU)')}
                {row('turfTiling', '초지 · 반복 무늬 분산')}
                {row(
                  'grassStands',
                  '초지 · 중원경의 입체 풀포기',
                  passes?.grassClumps === false && passes?.grassFringe === false,
                )}
                {row('turfShadows', '초지 · 잎과 이끼의 근접 그림자', passes?.shadows === false)}
              </>
            )}
            {row('grassCache', '초지 · 최근 지나온 타일 보관')}
            {row('grassCulling', '초지 · 보이지 않는 구역 제외')}
            {w.water &&
              row('mirrorSkyFit', '수면 · 반사 해상도에 맞춘 하늘', passes?.reflections === false)}
            {w.water &&
              row('grassReflection', '초지 · 수면의 개별 잎과 섬유', passes?.reflections === false)}
            {row('grassBlades', '초지 · 개별 잎')}
            {row('grassClumps', '초지 · 중거리 군락')}
            {row('grassFringe', '초지 · 원거리 윤곽')}
            {row('grassCanopy', '초지 · 지면 피복')}
            {row('grassSubstrate', '초지 · 암반 노출')}
          </>
        )}
        <p>선택은 월드에 저장됩니다. 같은 프레임에서 켜고 끄며 비용과 화면을 비교하세요.</p>
      </details>
    </section>
  )
}

function Environment({ s }: { s: Studio }) {
  const w = s.document!,
    e = w.environment
  const preset = qualityMode(w.render)
  const bank = e.mist ?? defaultMist
  const current = w.water?.current ?? defaultCurrent
  const flow = (key: keyof typeof current) => (value: number) =>
    s.change((w) => {
      if (w.water) w.water.current = { ...(w.water.current ?? defaultCurrent), [key]: value }
    }, 'water.current.' + key)
  const mist = (key: keyof typeof bank) => (value: number) =>
    s.change((w) => {
      w.environment.mist = { ...(w.environment.mist ?? defaultMist), [key]: value }
    }, 'environment.mist.' + key)
  const env =
    (key: 'azimuth' | 'elevation' | 'haze' | 'clouds' | 'cloudBase' | 'wind') => (value: number) =>
      s.change((w) => {
        w.environment[key] = value
      }, 'environment.' + key)
  const surface =
    (key: 'cover' | 'wetness' | 'snowLine' | 'snowDrift' | 'weathering') => (value: number) =>
      s.change((w) => {
        w.terrain[key] = value
      }, 'terrain.' + key)
  const strata = (key: 'strength' | 'heading' | 'dip' | 'period') => (value: number) =>
    s.change((w) => {
      w.terrain.strata![key] = value
    }, 'terrain.strata.' + key)
  const render = (key: 'bloom' | 'exposure' | 'resolution' | 'rockPixelError') => (value: number) =>
    s.change((w) => {
      w.render[key] = value
    }, 'render.' + key)
  return (
    <>
      <section>
        <h3>
          <Sun /> 조명
        </h3>
        <Slider
          name="태양 고도"
          value={e.elevation}
          range={limits.elevation}
          unit="°"
          set={env('elevation')}
        />
        <Slider name="방위각" value={e.azimuth} range={limits.azimuth} unit="°" set={env('azimuth')} />
        <Slider name="노출" value={w.render.exposure} range={limits.exposure} set={render('exposure')} />
        <Slider name="블룸" value={w.render.bloom} range={limits.bloom} set={render('bloom')} />
      </section>
      <section>
        <h3>
          <Wind /> 대기
        </h3>
        <Slider name="대기 밀도" value={e.haze} range={limits.haze} set={env('haze')} />
        <Slider name="구름량" value={e.clouds} range={limits.clouds} set={env('clouds')} />
        {w.terrain.elevation && w.render.passes?.volume !== false && (
          <Slider
            name="구름 밑면 높이"
            value={e.cloudBase ?? defaultCloudBase}
            range={limits.cloudBase}
            unit=" m"
            set={env('cloudBase')}
          />
        )}
        <Slider name="풍속" value={e.wind} range={limits.wind} unit=" m/s" set={env('wind')} />
        {w.terrain.elevation &&
          w.render.passes?.volume !== false &&
          w.render.passes?.atmosphere !== false && (
            <>
              <Slider
                name="안개층 고도"
                unit=" m"
                value={bank.height}
                range={limits.mistHeight}
                set={mist('height')}
              />
              <Slider
                name="안개층 반폭"
                unit=" m"
                value={bank.radius}
                range={limits.mistRadius}
                set={mist('radius')}
              />
              <Slider
                name="안개 소멸 계수"
                unit=" km⁻¹"
                value={bank.density}
                range={limits.mistDensity}
                set={mist('density')}
              />
            </>
          )}
      </section>
      {w.terrain.elevation && w.water && (
        <section>
          <h3>
            <Waves /> 수면
          </h3>
          <Slider
            name="물결 세기"
            value={w.water.ripples ?? 1}
            range={limits.ripples}
            set={(v) =>
              s.change((w) => {
                w.water!.ripples = v
              }, 'water.ripples')
            }
          />
          <Slider
            name="흐름 방위각"
            unit="°"
            value={current.heading}
            range={limits.azimuth}
            set={flow('heading')}
          />
          <Slider
            name="흐름 속도"
            unit=" m/s"
            value={current.speed}
            range={limits.currentSpeed}
            set={flow('speed')}
          />
          {w.water.shoreDepth !== undefined && (
            <Slider
              name="물가 전이 깊이"
              unit=" m"
              value={w.water.shoreDepth}
              range={limits.shoreDepth}
              set={(v) =>
                s.change((w) => {
                  w.water!.shoreDepth = v
                }, 'water.shoreDepth')
              }
            />
          )}
          {w.render.passes?.waterRefraction &&
            w.water.shoreDepth !== undefined &&
            ['빨강', '초록', '파랑'].map((name, i) => (
              <Slider
                key={name}
                name={'수중 감쇠 · ' + name}
                unit=" m⁻¹"
                value={(w.water!.extinction ?? defaultWaterExtinction)[i]}
                range={limits.extinction}
                set={(v) =>
                  s.change((next) => {
                    const coefficients = (next.water!.extinction ??= [...defaultWaterExtinction])
                    coefficients[i] = v
                  }, 'water.extinction.' + i)
                }
              />
            ))}
          {w.water.sediment && (
            <Slider
              name="부유물 소멸 계수"
              unit=" m⁻¹"
              value={w.water.sediment.density}
              range={limits.sediment}
              set={(v) =>
                s.change((w) => {
                  w.water!.sediment!.density = v
                }, 'water.sediment.density')
              }
            />
          )}
        </section>
      )}
      {w.terrain.weathering !== undefined && (
        <section>
          <h3>
            <Mountain /> 지형과 퇴적
          </h3>
          <Slider
            name={w.terrain.profile === 'desert' ? '사구의 풍식과 퇴적' : '사면 풍화와 물길'}
            value={w.terrain.weathering}
            range={limits.weathering}
            set={surface('weathering')}
          />
          <p>
            {w.terrain.profile === 'desert'
              ? '바람받이와 낮은 골의 모래 색 차이를 조절합니다.'
              : '능선의 암반과 집수 지점의 잔설·피복 차이를 조절합니다.'}
          </p>
        </section>
      )}
      {w.render.passes?.layeredMaterials && (
        <section>
          <h3>
            <Mountain /> 지표 재질 레이어
          </h3>
          {(
            [
              ['rock', '암반 밝기'],
              ['gravel', '자갈 피복'],
              ['sand', '모래 피복'],
              ['lichen', '지의류 피복'],
              ['detail', '미세 법선'],
              ['height', '자갈 변위 범위'],
            ] as const
          ).map(([key, label]) =>
            key === 'height' && !w.render.passes?.gravelRelief ? null : (
              <Slider
                key={key}
                name={label}
                value={w.terrain.materialLayers?.[key] ?? defaultLayers[key]}
                range={key === 'height' ? limits.gravelHeight : limits.layerStrength}
                unit={key === 'height' ? 'mm' : ''}
                set={(v) =>
                  s.change((next) => {
                    ;(next.terrain.materialLayers ??= {})[key] = v
                  }, 'terrain.materialLayers.' + key)
                }
              />
            ),
          )}
          <button
            type="button"
            onClick={() =>
              s.change((next) => {
                delete next.terrain.materialLayers
              })
            }
          >
            재질 기본값 복원
          </button>
        </section>
      )}
      {w.terrain.profile === 'tundra' && (
        <section>
          <h3>
            <Mountain /> 지표면
          </h3>
          <Slider
            name={w.terrain.elevation?.alpine ? '풀과 이끼 피복' : '이끼 피복'}
            value={w.terrain.cover ?? 0.7}
            range={limits.cover}
            set={surface('cover')}
          />
          {w.terrain.elevation?.alpine?.turfDepth !== undefined && (
            <Slider
              name="이끼층 두께"
              value={w.terrain.elevation.alpine.turfDepth}
              range={limits.turfDepth}
              unit="m"
              set={(v) =>
                s.change((next) => {
                  next.terrain.elevation!.alpine!.turfDepth = v
                }, 'terrain.elevation.alpine.turfDepth')
              }
            />
          )}
          {w.terrain.elevation?.alpine && (
            <Slider
              name="초지 잎 높이"
              value={w.terrain.elevation.alpine.grassHeight ?? 0.195}
              range={limits.grassHeight}
              unit="m"
              set={(v) =>
                s.change((next) => {
                  next.terrain.elevation!.alpine!.grassHeight = v
                }, 'terrain.elevation.alpine.grassHeight')
              }
            />
          )}
          <Slider
            name="젖음"
            value={w.terrain.wetness ?? 0.5}
            range={limits.wetness}
            set={surface('wetness')}
          />
          <Numeric
            name="설선"
            value={w.terrain.snowLine}
            range={limits.snowLine}
            unit="m"
            set={surface('snowLine')}
          />
          {w.terrain.snowDrift != null && (
            <Slider
              name="골짜기 적설"
              value={w.terrain.snowDrift}
              range={limits.snowDrift}
              set={surface('snowDrift')}
            />
          )}
          {w.terrain.strata && (
            <>
              <Slider
                name="광물색"
                value={w.terrain.strata.strength}
                range={limits.mineral}
                set={strata('strength')}
              />
              <Slider
                name="암층 방위"
                value={w.terrain.strata.heading}
                range={limits.azimuth}
                unit="°"
                set={strata('heading')}
              />
              <Slider
                name="암층 경사"
                value={w.terrain.strata.dip}
                range={limits.dip}
                unit="°"
                set={strata('dip')}
              />
              <Numeric
                name="층 간격"
                value={w.terrain.strata.period}
                range={limits.period}
                unit="m"
                set={strata('period')}
              />
            </>
          )}
        </section>
      )}
      <section>
        <h3>
          <Aperture /> 미리보기
        </h3>
        <label className="slider">
          품질 설정
          <select
            aria-label="품질 설정"
            value={preset}
            onChange={(ev) => s.setQuality(ev.target.value === 'draft' ? 'draft' : 'full')}
          >
            <option value="draft">초안 · 0.5×</option>
            <option value="full">표준 · 1×</option>
            {preset === 'custom' && (
              <option value="custom" disabled>
                사용자 설정
              </option>
            )}
          </select>
        </label>
        <label className="slider">
          진단 화면
          <select
            aria-label="진단 화면"
            title="F8로 전환 · PNG는 최종 색상으로 저장"
            value={s.renderer.debugView}
            onChange={(ev) => s.inspect(ev.currentTarget.value as DebugView)}
          >
            {s.diagnosticViews.map((view) => (
              <option key={view} value={view}>
                {debugViews[view]}
              </option>
            ))}
          </select>
        </label>
        {s.renderer.debugView === 'depth' && s.maxDepthLevel > 0 && (
          <Slider
            name="깊이 단계"
            range={{ min: 0, max: s.maxDepthLevel, step: 1, whole: true }}
            value={Math.min(s.renderer.debugLevel, s.maxDepthLevel)}
            set={(value) => s.inspect('depth', value)}
          />
        )}
        {s.renderer.debugView !== 'color' && (
          <small>불투명 표면만 표시합니다. PNG는 최종 색상으로 저장합니다.</small>
        )}
        <Slider
          name="렌더 배율"
          value={w.render.resolution}
          range={limits.resolution}
          unit="×"
          set={render('resolution')}
        />
        {w.render.rockPixelError !== undefined && (
          <Slider
            name="바위 허용 오차"
            value={w.render.rockPixelError}
            range={limits.rockPixelError}
            unit=" px"
            set={render('rockPixelError')}
          />
        )}
      </section>
      <Passes s={s} />
    </>
  )
}

const kinds = { viaduct: '고가교', halo: '고리', spire: '첨탑' }
function Generation({ s }: { s: Studio }) {
  const w = s.document!
  const object = s.objects.find((f) => f.id === s.selection)
  const change = (key: string, value: number) =>
    s.change(
      (next) => {
        const row = next.architecture.features.find((f) => f.id === s.selection)
        const field =
          next.rocks?.find((f) => f.id === s.selection) ??
          next.meadows?.find((f) => f.id === s.selection)
        if (row?.kind === 'spire' && key === 'count') {
          if (value === 1) delete row.repeat
          else
            row.repeat = {
              spacing: Math.max(1, row.width * 2),
              heading: 0,
              variation: 0,
              ...row.repeat,
              count: value,
            }
        } else if (row?.kind === 'spire' && row.repeat && Object.hasOwn(row.repeat, key)) {
          Object.assign(row.repeat, { [key]: value })
        } else if (row || field) Object.assign(row ?? field!, { [key]: value })
      },
      s.selection + '.' + key,
      true,
    )
  const input = (name: string, key: string, value: number, range: Range = limits.length, unit = 'm') => (
    <Numeric name={name} value={value} set={(v) => change(key, v)} range={range} unit={unit} />
  )
  let settings: ReactNode
  if (object && 'kind' in object) {
    if (object.kind === 'spire')
      settings = (
        <>
          {input('높이', 'height', object.height)}
          {input('반복 수', 'count', object.repeat?.count ?? 1, { ...limits.repeatCount, min: 1 }, '개')}
          {object.repeat && (
            <>
              {input('간격', 'spacing', object.repeat.spacing)}
              {input('반복 방향', 'heading', object.repeat.heading, limits.azimuth, '°')}
              {input('높이 변동폭', 'variation', object.repeat.variation, limits.variation, '')}
            </>
          )}
        </>
      )
    if (object.kind === 'viaduct')
      settings = (
        <>
          {input('주탑 높이', 'pylon', object.pylon)}
          {input('경간 수', 'spans', object.spans, limits.spans, '개')}
          <p>경간 수를 늘리면 같은 경로에서 교각 간격이 좁아집니다.</p>
        </>
      )
    if (object.kind === 'halo')
      settings = (
        <>
          {input('반지름', 'radius', object.radius)}
          {input('기울기', 'tilt', object.tilt, limits.azimuth, '°')}
          {input('분할 수', 'segments', object.segments, limits.segments, '개')}
        </>
      )
  } else if (object && 'family' in object) {
    settings = (
      <>
        {input('후보 포기 수', 'count', object.count, limits.clumps, '개')}
        {input('풀 높이', 'height', object.height, limits.bladeHeight)}
        {input('분포 반경', 'radius', object.radius, limits.radius)}
        {w.terrain.elevation?.dunes && (
          <>
            <Slider
              name="풍상면 밀도 감소"
              value={object.windwardThinning ?? 0}
              range={limits.windwardThinning}
              set={(value) => change('windwardThinning', value)}
            />
            <p>
              사구의 바람이 향하는 {w.terrain.elevation.dunes.heading}° 방향으로 높아지는 비탈에서 풀을
              줄입니다.
            </p>
          </>
        )}
        <p>수면, 기울기, 군집 밀도에 따라 일부 후보는 제외됩니다.</p>
      </>
    )
  } else if (object)
    settings = (
      <>
        {input('바위 수', 'count', object.count, limits.stones, '개')}
        {w.terrain.weathering !== undefined && (
          <>
            <Slider
              name="너덜 퇴적 편향"
              value={object.talusBias ?? 0}
              range={limits.talusBias}
              set={(v) => change('talusBias', v)}
            />
            <p>같은 바위 후보에서 급경사와 노출된 꼭대기의 돌을 줄여 골과 산기슭에 더 많이 남깁니다.</p>
          </>
        )}
        {w.water && (
          <Slider
            name="물가 퇴적 편향"
            value={object.shoreBias ?? 0}
            range={limits.shoreBias}
            set={(v) => change('shoreBias', v)}
          />
        )}
        {input('분포 반경', 'radius', object.radius, limits.radius)}
      </>
    )
  return (
    <>
      <section key={s.selection}>
        <h3>
          <Boxes /> 생성기
        </h3>
        {object ? (
          <>
            <select
              className="objects"
              aria-label="생성기 선택"
              value={s.selection}
              onChange={(ev) => {
                s.select(ev.target.value)
                ev.target.blur()
              }}
            >
              {s.objects.map((f) => (
                <option key={f.id} value={f.id}>
                  {'kind' in f
                    ? kinds[f.kind]
                    : 'family' in f
                      ? f.family === 'sedge'
                        ? '사초'
                        : '황새풀'
                      : '바위'}{' '}
                  · {f.id}
                </option>
              ))}
            </select>
            {settings}
            {'kind' in object && input('폭', 'width', object.width)}
            <p>뷰포트에서 부재, 바위, 풀을 클릭해 생성기를 선택할 수 있습니다.</p>
          </>
        ) : (
          <p>이 월드에는 생성기가 없습니다.</p>
        )}
      </section>
      <section>
        <h3>
          <Mountain /> 지형과 배치
        </h3>
        <Numeric
          name="시드"
          value={w.seed}
          range={limits.seed}
          set={(seed) =>
            s.change(
              (w) => {
                w.seed = seed
              },
              'seed',
              true,
            )
          }
        />
        <Numeric
          name="기복"
          value={w.terrain.relief}
          range={limits.length}
          unit="m"
          set={(v) =>
            s.change(
              (w) => {
                w.terrain.relief = v
              },
              'terrain.relief',
              true,
            )
          }
        />
        {w.terrain.profile !== 'desert' && (
          <>
            <Numeric
              name="계곡 폭"
              value={w.terrain.valley}
              range={limits.length}
              unit="m"
              set={(v) =>
                s.change(
                  (w) => {
                    w.terrain.valley = v
                  },
                  'terrain.valley',
                  true,
                )
              }
            />
            <Numeric
              name="기준 파장"
              value={w.terrain.frequency}
              range={limits.length}
              unit="m"
              set={(v) =>
                s.change(
                  (w) => {
                    w.terrain.frequency = v
                  },
                  'terrain.frequency',
                  true,
                )
              }
            />
          </>
        )}
        <Numeric
          name="지형 분할"
          value={w.render.terrainCells}
          range={limits.terrainCells}
          unit="칸"
          set={(v) =>
            s.change(
              (next) => {
                next.render.terrainCells = v
              },
              'render.terrainCells',
              true,
            )
          }
        />
        {w.terrain.elevation && (
          <label
            className="pass"
            title="중앙 32 km는 편집과 지면 추적에 사용하고, 바깥은 원경으로 그립니다."
          >
            원경 확장 · 80 km
            <input
              type="checkbox"
              aria-label="원경 확장"
              checked={w.terrain.elevation.surround ?? false}
              onChange={(event) => {
                const enabled = event.currentTarget.checked
                s.change(
                  (next) => {
                    const field = next.terrain.elevation!
                    if (enabled) field.surround = true
                    else delete field.surround
                  },
                  'terrain.elevation.surround',
                  true,
                )
              }}
            />
          </label>
        )}
        {w.terrain.elevation?.alpine && (
          <Numeric
            name="암반 절리 강도"
            range={limits.fracture}
            value={w.terrain.elevation.alpine.fracture}
            set={(v) =>
              s.change(
                (next) => {
                  next.terrain.elevation!.alpine!.fracture = v
                },
                'terrain.elevation.alpine.fracture',
                true,
              )
            }
          />
        )}
        {w.terrain.elevation && (
          <Numeric
            name="능선 세부 강도"
            value={w.terrain.elevation.ridgeDetail ?? 1}
            range={limits.ridgeDetail}
            set={(v) =>
              s.change(
                (w) => {
                  w.terrain.elevation!.ridgeDetail = v
                },
                'terrain.elevation.ridgeDetail',
                true,
              )
            }
          />
        )}
        {w.terrain.elevation && (
          <Numeric
            name="물길 절개"
            value={w.terrain.elevation.incision ?? 0}
            range={limits.incision}
            unit="m"
            set={(v) =>
              s.change(
                (w) => {
                  w.terrain.elevation!.incision = v
                },
                'terrain.elevation.incision',
                true,
              )
            }
          />
        )}
        {w.terrain.profile === 'tundra' && w.terrain.elevation && (
          <Numeric
            name="사면 침식골 깊이"
            value={w.terrain.elevation.gullyDepth ?? 0}
            range={limits.gullyDepth}
            unit="m"
            set={(v) =>
              s.change(
                (next) => {
                  next.terrain.elevation!.gullyDepth = v
                },
                'terrain.elevation.gullyDepth',
                true,
              )
            }
          />
        )}
        {w.terrain.elevation?.dunes && (
          <>
            <Numeric
              name="사구 높이"
              value={w.terrain.elevation.dunes.height}
              range={limits.duneHeight}
              unit="m"
              set={(v) =>
                s.change(
                  (w) => {
                    w.terrain.elevation!.dunes!.height = v
                  },
                  'terrain.elevation.dunes.height',
                  true,
                )
              }
            />
            <Numeric
              name="사구 파장"
              value={w.terrain.elevation.dunes.wavelength}
              range={limits.duneWavelength}
              unit="m"
              set={(v) =>
                s.change(
                  (next) => {
                    next.terrain.elevation!.dunes!.wavelength = v
                  },
                  'terrain.elevation.dunes.wavelength',
                  true,
                )
              }
            />
            <Numeric
              name="모래 이동 방향"
              value={w.terrain.elevation.dunes.heading}
              range={limits.azimuth}
              unit="°"
              set={(v) =>
                s.change(
                  (next) => {
                    next.terrain.elevation!.dunes!.heading = v
                  },
                  'terrain.elevation.dunes.heading',
                  true,
                )
              }
            />
            {w.terrain.elevation.dunes.playaLevel !== undefined && (
              <Numeric
                name="마른 하상 높이"
                value={w.terrain.elevation.dunes.playaLevel}
                range={limits.playaLevel}
                unit="m"
                set={(v) =>
                  s.change(
                    (next) => {
                      next.terrain.elevation!.dunes!.playaLevel = v
                    },
                    'terrain.elevation.dunes.playaLevel',
                    true,
                  )
                }
              />
            )}
            <p>
              북쪽이 0°, 동쪽이 90°입니다.{' '}
              {w.terrain.profile === 'desert' && '작은 사구의 높이는 파장의 6.8%까지 적용됩니다.'}
            </p>
          </>
        )}
        {!!w.rocks?.length && <p>분할 수를 변경하면 바위가 닿는 지형의 높이도 바뀝니다.</p>}
        <p>Enter 또는 포커스 이동으로 적용합니다. Esc로 입력을 취소합니다.</p>
      </section>
    </>
  )
}

function CameraPanel({ s }: { s: Studio }) {
  const w = s.document!,
    pose = s.pose!
  return (
    <>
      <section>
        <h3>
          <Camera /> {s.following ? '지표 추적' : s.engine.manual ? '자유 카메라' : '경로 카메라'}
        </h3>
        <div className="xyz">
          {pose.eye.map((x, i) => (
            <span key={i}>
              <b>{'XYZ'[i]}</b>
              {x.toFixed(1)}
            </span>
          ))}
        </div>
        <Slider
          name="수직 화각"
          value={pose.fov}
          range={limits.fov}
          unit="°"
          set={(v) => s.setLens(v)}
        />
        <p>
          {s.engine.manual
            ? '자유 시점을 카메라 경로에 넣으려면 키를 저장하세요.'
            : '화각을 바꾸면 현재 프레임에 키를 기록합니다.'}
        </p>
        <button className="line" onClick={() => s.setKey()}>
          <DiamondPlus /> 키 저장 · {timecode(s.engine.clock.time)}
        </button>
        <Numeric
          name="이동 속도"
          value={s.speed}
          range={{ min: 1, max: 4000, step: 1, whole: false }}
          unit="m/s"
          set={(v) => {
            s.speed = v
            s.refresh()
          }}
        />
        <div className="speed">
          {[
            ['근접', 1],
            ['비행', 180],
            ['횡단', 2000],
          ].map(([label, speed]) => (
            <button
              key={speed}
              className={s.speed === speed ? 'active' : ''}
              onClick={() => {
                s.speed = Number(speed)
                s.refresh()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3>
          <Bookmark /> 북마크
        </h3>
        {w.bookmarks?.map((mark) => (
          <div className="mark" key={mark.id}>
            <button onClick={() => s.recall(mark.id)} title={mark.id}>
              {mark.label} <output>#{mark.frame}</output>
            </button>
            <button aria-label={mark.label + ' 삭제'} onClick={() => s.deleteBookmark(mark.id)}>
              <Trash2 />
            </button>
          </div>
        ))}
        <button className="line" onClick={() => s.addBookmark()}>
          <BookmarkPlus /> 시점 추가 · #{s.frameNumber}
        </button>
      </section>
      <section>
        <button className="line" onClick={() => s.toggleGate()}>
          {s.gate ? '창에 맞추기' : '2.40:1 구도 보기'}
        </button>
        <button className="line" disabled={s.capturing} onClick={() => void s.capture(true)}>
          <Camera /> 2592 × 1080 PNG
        </button>
        <p>현재 프레임을 2.40:1로 캡처합니다. 수직 화각은 유지합니다.</p>
      </section>
    </>
  )
}
export function Inspector({ s }: { s: Studio }) {
  return (
    <aside inert={!s.acceptsEdits}>
      <div className="sticky">
        <div className="heading">
          속성
          <button
            className="icon"
            aria-label="속성 닫기"
            onClick={() => {
              s.inspector = false
              s.refresh()
            }}
          >
            <X />
          </button>
        </div>
        <div className="tabs">
          {(['environment', 'generation', 'camera', 'composition'] as const).map((id, i) => (
            <button
              aria-pressed={s.panel === id}
              disabled={s.loading}
              key={id}
              onClick={(e) => {
                s.panel = id
                e.currentTarget.closest('aside')!.scrollTop = 0
                s.refresh()
              }}
            >
              {['환경', '생성', '카메라', '합성'][i]}
            </button>
          ))}
        </div>
      </div>
      {s.panel === 'environment' ? (
        <Environment s={s} />
      ) : s.panel === 'generation' ? (
        <Generation s={s} />
      ) : s.panel === 'composition' ? (
        <CompositionPanel s={s} />
      ) : (
        <CameraPanel s={s} />
      )}
      <section className="file-actions">
        <button className="line" onClick={() => void s.saveAs()}>
          <Save /> 월드 저장 <kbd>{shortcut}S</kbd>
        </button>
        <button className="line" disabled={s.loading} onClick={() => void s.load(s.active)}>
          <RotateCcw /> 원본 다시 읽기
        </button>
      </section>
    </aside>
  )
}
export function FrameInput({ s }: { s: Studio }) {
  return (
    <Numeric
      name="프레임"
      id="frame-number"
      value={s.frameNumber}
      range={{ min: 0, max: s.lastFrame, step: 1, whole: true }}
      set={(v) => s.seekFrame(v)}
    />
  )
}
