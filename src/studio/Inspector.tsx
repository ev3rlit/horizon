import { useState, type ReactNode } from 'react'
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
import type { World } from '../engine/world'
import { pigments, setPigment } from '../engine/pigments'
import { limits, type Range } from '../engine/limits'
import { qualityMode, canTraceTerrain } from '../engine/policy'
import { timecode } from '../engine/shot'
import { defaultLighting, defaultMist, defaultCloudBase, defaultCurrent } from '../engine/time'
import type { Studio } from './controller'
import { availableScans, scanRegion, hasScans } from '../three/scan-pack'
import { shortcut } from '../host/platform'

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
        {Number(value.toFixed(2))}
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

export function Numeric({
  name,
  value,
  range,
  set,
  unit = '',
  id,
}: {
  name: string
  value: number
  range: Range
  set: (v: number) => void
  unit?: string
  id?: string
}) {
  const [text, edit] = useState<string>()
  const { min, max, whole } = range
  return (
    <label className="numeric">
      <span>{name}</span>
      <input
        id={id}
        type="number"
        required
        aria-label={name}
        {...{ min, max }}
        step={whole ? 1 : 'any'}
        value={text ?? Number(value.toFixed(5))}
        onChange={(e) => edit(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          const node = e.target
          if (text !== undefined && node.validity.valid) set(node.valueAsNumber)
          edit(undefined)
        }}
        onKeyDown={(e) => {
          if (e.code === 'Enter' || e.code === 'NumpadEnter') {
            e.preventDefault()
            if (e.currentTarget.reportValidity()) e.currentTarget.blur()
          } else if (e.code === 'Escape') {
            e.currentTarget.value = String(value)
            e.currentTarget.blur()
          }
        }}
      />
      {unit && <small>{unit}</small>}
    </label>
  )
}

function Passes({ s }: { s: Studio }) {
  const w = s.document!
  const passes = w.render.passes
  const pack = availableScans(w)
  type Pass = keyof NonNullable<World['render']['passes']>
  const row = (key: Pass, name: string, disabled = false) => (
    <label className="pass">
      {name}
      <input
        type="checkbox"
        aria-label={name}
        checked={!disabled && passes?.[key] !== false}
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
        {w.terrain.elevation && row('volume', '체적 구름 (끄면 얇은 구름층)')}
        {row('atmosphere', '고도와 거리 안개')}
        {row('shadows', '태양 그림자')}
        {(!!w.rocks?.length || !!w.terrain.elevation?.piedmont || (!!w.terrain.ledges && hasScans(w))) &&
          row('contactShadows', '바위 근접 그림자', passes?.shadows === false)}
        {w.water && row('reflections', '수면 반사')}
        {scanRegion(w) && row('scans', pack ? 'Quixel Megascans' : 'Quixel Megascans · 미설치', !pack)}
        {((w.terrain.elevation && !!w.rocks?.length) || (w.terrain.ledges && hasScans(w))) && (
          <label className="pass">
            바위 형상 단순화
            <input
              type="checkbox"
              aria-label="바위 형상 단순화"
              checked={w.render.rockDetail === 'compact'}
              onChange={(e) => {
                const compact = e.currentTarget.checked
                s.change((next) => {
                  next.render.rockDetail = compact ? 'compact' : 'full'
                })
              }}
            />
          </label>
        )}
        <p>선택은 월드에 저장됩니다. 같은 프레임에서 켜고 끄며 비용과 화면을 비교하세요.</p>
      </details>
    </section>
  )
}

function TraceStill({ s }: { s: Studio }) {
  const [high, setHigh] = useState(false)
  const supported = s.renderer.backend === 'WebGPU' && !s.renderer.device.software
  return (
    <details className="passes">
      <summary>경로 추적 PNG</summary>
      {supported ? (
        <>
          <p>
            현재 시점에서 지형과 바위의 태양 그림자, 확산 반사 2회를 계산합니다. 풀과 모래 먼지는 실시간
            렌더링으로 합성합니다. 저장 비율은 2.40:1입니다.
          </p>
          <label className="slider">
            화질
            <select
              aria-label="경로 추적 화질"
              disabled={s.capturing}
              value={high ? 'full' : 'proof'}
              onChange={(e) => setHigh(e.target.value === 'full')}
            >
              <option value="proof">1440 × 600 · 32 spp</option>
              <option value="full">2592 × 1080 · 96 spp</option>
            </select>
          </label>
          {s.traceProgress ? (
            <button className="line" aria-label="경로 추적 취소" onClick={() => s.stopTrace()}>
              <X />
              {s.traceProgress} · 취소
            </button>
          ) : (
            <button className="line" disabled={s.capturing} onClick={() => void s.captureLighting(high)}>
              <Camera />
              경로 추적 저장
            </button>
          )}
        </>
      ) : (
        <p>경로 추적에는 하드웨어 WebGPU가 필요합니다.</p>
      )}
    </details>
  )
}

function Environment({ s }: { s: Studio }) {
  const w = s.document!,
    e = w.environment
  const preset = qualityMode(w.render)
  const transport = w.terrain.elevation?.dunes?.transport
  const layer = w.terrain.elevation?.piedmont
  const budget = s.engine.terrain?.piedmont?.budget
  const lighting = e.lighting ?? defaultLighting
  const light = (key: keyof typeof lighting) => (value: number) =>
    s.change((doc) => {
      doc.environment.lighting = { ...(doc.environment.lighting ?? defaultLighting), [key]: value }
    }, 'environment.lighting.' + key)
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
  const render = (key: 'bloom' | 'exposure' | 'resolution') => (value: number) =>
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
        {(transport || hasScans(w) || e.lighting) && (
          <>
            <Slider
              name="직사광"
              value={lighting.direct}
              range={limits.lightPower}
              set={light('direct')}
              unit="×"
            />
            <Slider
              name="하늘광"
              value={lighting.sky}
              range={limits.lightPower}
              set={light('sky')}
              unit="×"
            />
            <Slider
              name="지면 반사광"
              value={lighting.bounce}
              range={limits.lightPower}
              set={light('bounce')}
              unit="×"
            />
          </>
        )}
        <Slider name="노출" value={w.render.exposure} range={limits.exposure} set={render('exposure')} />
        <Slider name="블룸" value={w.render.bloom} range={limits.bloom} set={render('bloom')} />
        {canTraceTerrain(w) && <TraceStill s={s} />}
      </section>
      {w.terrain.ledges && hasScans(w) && (
        <section>
          <details className="passes">
            <summary>
              암벽과 자갈 ·{' '}
              {w.terrain.ledges.face === 'ledge'
                ? '화산암 절벽'
                : w.terrain.ledges.face === 'crag'
                  ? '용암 노두'
                  : '사암 절벽'}
            </summary>
            <Slider
              name="근경 자갈 밀도"
              range={limits.pebbles}
              value={w.terrain.ledges.pebbles ?? 0}
              unit="개/m²"
              set={(v) =>
                s.change(
                  (doc) => {
                    doc.terrain.ledges!.pebbles = v
                  },
                  'terrain.ledges.pebbles',
                  true,
                )
              }
            />
            {w.terrain.ledges.fields.map((field, i) => (
              <Numeric
                key={i}
                name={'암벽 폭 상한 ' + (i + 1)}
                range={limits.ledgeSpan}
                value={field.span}
                unit="m"
                set={(v) =>
                  s.change(
                    (doc) => {
                      doc.terrain.ledges!.fields[i].span = v
                    },
                    'terrain.ledges.fields.' + i + '.span',
                    true,
                  )
                }
              />
            ))}
            <div className="mountain-actions">
              <button disabled={s.loading} onClick={() => void s.arrangeLedges()}>
                다음 암벽 배치
              </button>
              <button
                disabled={s.loading || w.terrain.ledges.seed === undefined}
                onClick={() => void s.arrangeLedges(true)}
              >
                기본 배치
              </button>
            </div>
            <p>
              배치 시드 {w.terrain.ledges.seed ?? w.seed} · 산세는 유지하고 암벽과 낙석만 다시
              배치합니다. 새 바위와 겹친 시점은 높이를 맞춥니다.
            </p>
          </details>
        </section>
      )}
      <section>
        <h3>
          <Wind /> 대기
        </h3>
        <Slider name="대기 밀도" value={e.haze} range={limits.haze} set={env('haze')} />
        <Slider name="구름량" value={e.clouds} range={limits.clouds} set={env('clouds')} />
        {w.terrain.elevation && w.render.passes?.volume === false && (
          <label className="slider">
            상층운
            <select
              aria-label="상층운"
              value={e.skylight ?? ''}
              onChange={(event) => {
                const id = event.target.value as NonNullable<typeof e.skylight> | ''
                s.change((doc) => {
                  if (id) doc.environment.skylight = id
                  else delete doc.environment.skylight
                })
              }}
            >
              <option value="">절차적 구름</option>
              <option value="overcast">흐린 하늘</option>
              <option value="cumulus">뭉게구름</option>
              <option value="veiled">옅은 박무</option>
              <option value="sunset">저녁 구름</option>
            </select>
          </label>
        )}
        {w.terrain.elevation && (
          <Slider
            name="구름 밑면 높이"
            value={e.cloudBase ?? defaultCloudBase}
            range={limits.cloudBase}
            unit=" m"
            set={env('cloudBase')}
          />
        )}
        <Slider name="풍속" value={e.wind} range={limits.wind} unit=" m/s" set={env('wind')} />
        {w.terrain.elevation && w.render.passes?.atmosphere !== false && (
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
      {(transport || w.terrain.weathering != null) && (
        <section>
          <h3>
            <Wind /> 사막 지표
          </h3>
          {w.terrain.weathering != null && (
            <Slider
              name="풍화 강도"
              value={w.terrain.weathering}
              range={limits.weathering}
              set={surface('weathering')}
            />
          )}
          {transport && (
            <>
              {(
                [
                  ['rippleSpacing', '모래결 간격', ' m'],
                  ['rippleStrength', '모래결 강도', ''],
                  ['deposition', '퇴적 강도', ''],
                  ['saltation', '모래 비산', ''],
                ] as const
              ).map(([key, name, unit]) => (
                <Slider
                  key={key}
                  name={name}
                  unit={unit}
                  value={transport[key]}
                  range={limits[key]}
                  set={(v) =>
                    s.change((doc) => {
                      doc.terrain.elevation!.dunes!.transport![key] = v
                    }, 'terrain.elevation.dunes.transport.' + key)
                  }
                />
              ))}
              <p>
                풍속의 절댓값이 3 m/s를 넘으면 모래가 날립니다. 음수로 바꾸면 비산 방향이 뒤집힙니다.
              </p>
              {s.engine.terrain?.sand && (
                <p className="sand-volumes" aria-label="지형 이동량">
                  <span>침식 {s.engine.terrain.sand.removed.toFixed(1)} m³</span>
                  <span>퇴적 {s.engine.terrain.sand.deposited.toFixed(1)} m³</span>
                </p>
              )}
              {layer && budget && (
                <details>
                  <summary>침식과 퇴적 부피</summary>
                  <p>
                    중앙 32 km 격자의 퇴적물 이동량입니다. 융기·하각과 바람에 의한 모래 이동은
                    제외됩니다.
                  </p>
                  <div className="mineral-budget">
                    {(
                      [
                        ['removed', '침식'],
                        ['gravel', '굵은 입자 퇴적'],
                        ['fines', '고운 입자 퇴적'],
                        ['trapped', '함몰지 잔류'],
                        ['exported', '경계 유출'],
                      ] as const
                    ).map(([key, label]) => (
                      <span key={key}>
                        {label}
                        <b>{Math.round(budget[key]).toLocaleString('ko-KR')} m³</b>
                      </span>
                    ))}
                  </div>
                </details>
              )}
              <select
                className="objects"
                aria-label={layer ? '산지 진단' : '모래 마스크'}
                value={s.renderer.sandInspection || ''}
                onChange={(e) => {
                  const mode = e.currentTarget.value
                  s.renderer.sandInspection =
                    mode === 'bed' ||
                    mode === 'wind' ||
                    mode === 'materials' ||
                    mode === 'sediment' ||
                    mode === 'relief'
                      ? mode
                      : false
                  s.invalidate()
                }}
              >
                <option value="">원래 색</option>
                {layer && (
                  <>
                    <option value="relief">단색 지형</option>
                    <option value="materials">암석 · 자갈 · 모래 · 마른땅</option>
                    <option value="sediment">유역 침식과 퇴적</option>
                  </>
                )}
                <option value="wind">바람과 모래결</option>
                {s.engine.terrain?.sand && <option value="bed">침식과 퇴적</option>}
              </select>
              {s.renderer.sandInspection && (
                <p>
                  {s.renderer.sandInspection === 'relief'
                    ? '바위와 재질을 숨기고 지형 메시의 경사만 봅니다.'
                    : s.renderer.sandInspection === 'materials'
                      ? '미세 요철을 반영한 네 재질의 비율입니다. M에서 바탕 비율을 확인하세요.'
                      : s.renderer.sandInspection === 'bed' || s.renderer.sandInspection === 'sediment'
                        ? '주황은 낮아진 지면, 청록은 높아진 지면입니다.'
                        : '빨강은 바람 그늘, 초록은 화면에 남는 모래결, 파랑은 지표 비산입니다.'}{' '}
                  PNG에는 원래 색으로 저장됩니다.
                </p>
              )}
            </>
          )}
        </section>
      )}
      {w.terrain.profile === 'tundra' && (
        <section>
          <h3>
            <Mountain /> 지표면
          </h3>
          {layer ? (
            <>
              <div className="mineral-palette">
                {(
                  [
                    ['rock', '암석'],
                    ['high', '자갈'],
                    ['sand', '모래'],
                    ['earth', '마른땅'],
                  ] as const
                ).map(([key, name]) => (
                  <label key={key}>
                    {name}
                    <input
                      type="color"
                      aria-label={name + ' 색'}
                      value={pigments(w)[key]}
                      onChange={(e) => {
                        const value = e.currentTarget.value
                        s.change((doc) => setPigment(doc, key, value), 'terrain.pigment.' + key)
                      }}
                    />
                  </label>
                ))}
              </div>
              {(
                [
                  ['contrast', '재질 경계'],
                  ['varnish', '암석 피막'],
                  ['cracks', '마른땅 균열'],
                ] as const
              ).map(([key, name]) => (
                <Slider
                  key={key}
                  name={name}
                  range={limits.mineral}
                  value={layer[key]}
                  set={(v) =>
                    s.change((doc) => {
                      doc.terrain.elevation!.piedmont![key] = v
                    }, 'terrain.elevation.piedmont.' + key)
                  }
                />
              ))}
            </>
          ) : (
            <>
              <Slider
                name="이끼 피복"
                value={w.terrain.cover ?? 0.7}
                range={limits.cover}
                set={surface('cover')}
              />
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
            </>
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
            onChange={(ev) =>
              s.setQuality(
                ev.target.value === 'draft' || ev.target.value === 'balanced' ? ev.target.value : 'full',
              )
            }
          >
            <option value="draft">초안 · 0.5×</option>
            <option value="balanced">균형 · 0.75×</option>
            <option value="full">표준 · 1×</option>
            {preset === 'custom' && (
              <option value="custom" disabled>
                사용자 설정
              </option>
            )}
          </select>
        </label>
        <Slider
          name="렌더 배율"
          value={w.render.resolution}
          range={limits.resolution}
          unit="×"
          set={render('resolution')}
        />
        <label
          className="pass"
          title="이동이나 재생 중에만 조절됩니다. 저장과 캡처에는 렌더 배율이 적용됩니다."
        >
          이동 중 자동 해상도 (V)
          <input
            type="checkbox"
            aria-label="이동 중 자동 해상도"
            checked={s.automatic}
            onChange={() => s.toggleResolution()}
          />
        </label>
      </section>
      <Passes s={s} />
    </>
  )
}

const kinds = { viaduct: '고가교', halo: '고리', spire: '첨탑' }
function Generation({ s }: { s: Studio }) {
  const w = s.document!
  const layer = w.terrain.elevation?.piedmont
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
        {w.terrain.elevation?.dunes &&
          input(
            '풍상면 밀도 감소',
            'windwardThinning',
            object.windwardThinning ?? 0,
            limits.windwardThinning,
            '',
          )}
        {input('분포 반경', 'radius', object.radius, limits.radius)}
        <p>수면, 기울기, 군집 밀도에 따라 일부 후보는 제외됩니다.</p>
      </>
    )
  } else if (object)
    settings = (
      <>
        {input('바위 수', 'count', object.count, limits.stones, '개')}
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
                        : f.family === 'fescue'
                          ? '들풀'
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
        {layer ? (
          <>
            <div className="mountain-actions">
              <button disabled={s.loading} onClick={() => void s.mountain('survey')}>
                실측 기복
              </button>
              <button disabled={s.loading} onClick={() => void s.mountain('next')}>
                다음 시드 생성
              </button>
            </div>
            <p>
              두 버튼은 지면에 맞춰 촬영 경로와 북마크 높이도 조정합니다. 시드 값을 직접 입력하면 저장한
              카메라 좌표가 유지됩니다.
            </p>
            {(
              [
                ['deformation', '산맥 변형량', limits.deformation, ''],
                ['erosion', '침식 상한', limits.erosion, 'm'],
                ['runout', '퇴적물 이동 거리', limits.runout, 'm'],
                ['gravelShare', '굵은 입자 비율', limits.mineral, ''],
                ['basinLevel', '분지 기준 높이', limits.playaLevel, 'm'],
                ['pebbles', '근경 자갈 밀도', limits.pebbles, '개/m²'],
              ] as const
            ).map(([key, name, range, unit]) => (
              <Numeric
                key={key}
                name={name}
                unit={unit}
                value={layer[key]}
                range={range}
                set={(v) =>
                  s.change(
                    (doc) => {
                      doc.terrain.elevation!.piedmont![key] = v
                    },
                    'terrain.elevation.piedmont.' + key,
                    true,
                  )
                }
              />
            ))}
            <p>
              실측 기복은 변형과 침식을 끕니다. 실행 취소로 돌아가거나 산맥 변형량을 높인 뒤 다음 시드를
              생성하세요.
            </p>
          </>
        ) : (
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
        {w.terrain.elevation?.sampling === 'adaptive' && (
          <label
            className="pass"
            title="정밀 중심에서 멀리 보이는 산마루에 더 많은 삼각형을 배정합니다."
          >
            먼 능선 보강
            <input
              type="checkbox"
              aria-label="먼 능선 보강"
              checked={w.terrain.elevation.skyline ?? false}
              onChange={(event) => {
                const active = event.currentTarget.checked
                s.change(
                  (next) => {
                    const field = next.terrain.elevation!
                    if (active) field.skyline = true
                    else delete field.skyline
                  },
                  'terrain.elevation.skyline',
                  true,
                )
              }}
            />
          </label>
        )}
        {w.terrain.elevation && (!layer || layer.inset) && (
          <Numeric
            name={layer ? '정밀 표고 강도' : '능선 세부 강도'}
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
            name={layer ? '융기·하각 상한' : '물길 절개'}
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
        {w.terrain.elevation?.biome && (
          <>
            <label className="slider">
              근경 들풀
              <input
                type="checkbox"
                aria-label="근경 들풀"
                checked={!!w.groundCover}
                onChange={(e) => {
                  const active = e.target.checked
                  s.change((doc) => {
                    if (active)
                      doc.groundCover = {
                        height: 0.28,
                        density: doc.terrain.elevation?.biome === 'grassland' ? 15 : 0.15,
                      }
                    else delete doc.groundCover
                  })
                }}
              />
            </label>
            {w.groundCover && (
              <>
                <Numeric
                  name="근경 밀도"
                  unit="포기/m²"
                  value={w.groundCover.density}
                  range={limits.tuftDensity}
                  set={(v) =>
                    s.change(
                      (doc) => {
                        doc.groundCover!.density = v
                      },
                      'groundCover.density',
                      true,
                    )
                  }
                />
                <Numeric
                  name="근경 높이"
                  unit="m"
                  value={w.groundCover.height}
                  range={limits.coverHeight}
                  set={(v) =>
                    s.change(
                      (doc) => {
                        doc.groundCover!.height = v
                      },
                      'groundCover.height',
                      true,
                    )
                  }
                />
              </>
            )}
          </>
        )}
        {!layer && w.terrain.profile === 'tundra' && w.terrain.elevation && (
          <Numeric
            name="암벽 절리"
            value={w.terrain.elevation.jointing ?? 0}
            range={limits.jointing}
            set={(v) =>
              s.change(
                (w) => {
                  w.terrain.elevation!.jointing = v
                },
                'terrain.elevation.jointing',
                true,
              )
            }
          />
        )}
        {w.terrain.elevation?.trail &&
          (['width', 'depth'] as const).map((key) => (
            <Numeric
              key={key}
              name={key === 'width' ? '길 폭' : '길 깊이'}
              value={w.terrain.elevation!.trail![key]}
              range={key === 'width' ? limits.trailWidth : limits.trailDepth}
              unit="m"
              set={(v) =>
                s.change(
                  (w) => {
                    w.terrain.elevation!.trail![key] = v
                  },
                  'terrain.elevation.trail.' + key,
                  true,
                )
              }
            />
          ))}
        {w.terrain.elevation?.trail && (
          <>
            <label className="slider">
              <span>길 경사 완화</span>
              <input
                type="checkbox"
                checked={w.terrain.elevation.trail.gradeLimit !== undefined}
                onChange={(event) => {
                  const active = event.currentTarget.checked
                  s.change((doc) => {
                    const line = doc.terrain.elevation!.trail!
                    if (active) line.gradeLimit = 24
                    else delete line.gradeLimit
                  })
                }}
              />
            </label>
            {w.terrain.elevation.trail.gradeLimit !== undefined && (
              <Numeric
                name="목표 경사"
                unit="%"
                value={w.terrain.elevation.trail.gradeLimit}
                range={limits.trailGrade}
                set={(v) =>
                  s.change(
                    (doc) => {
                      doc.terrain.elevation!.trail!.gradeLimit = v
                    },
                    'terrain.elevation.trail.gradeLimit',
                    true,
                  )
                }
              />
            )}
          </>
        )}
        {w.terrain.elevation?.dunes &&
          (
            [
              ['height', layer ? '바람 그늘 두께' : '사구 높이', limits.duneHeight, 'm'],
              ['heading', '모래 이동 방위', limits.azimuth, '°'],
              ['wavelength', layer ? '모래 퇴적 폭' : '사구 간격', limits.duneWavelength, 'm'],
              ['bankHeight', '암벽 뒤 퇴적 높이', limits.bankHeight, 'm'],
              ['playaLevel', '마른 하상 기준', limits.playaLevel, 'm'],
            ] as const
          ).map(([key, name, range, unit]) => {
            const value = w.terrain.elevation!.dunes![key]
            if (value === undefined) return null
            return (
              <Numeric
                key={key}
                name={name}
                value={value}
                range={range}
                unit={unit}
                set={(v) =>
                  s.change(
                    (doc) => {
                      doc.terrain.elevation!.dunes![key] = v
                    },
                    'terrain.elevation.dunes.' + key,
                    true,
                  )
                }
              />
            )
          })}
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
          {(['environment', 'generation', 'camera'] as const).map((id, i) => (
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
              {['환경', '생성', '카메라'][i]}
            </button>
          ))}
        </div>
      </div>
      {s.panel === 'environment' ? (
        <Environment s={s} />
      ) : s.panel === 'generation' ? (
        <Generation s={s} />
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
