import { useId, useState } from 'react'
import { Aperture, Crosshair, Unplug } from 'lucide-react'
import type { WorldFrame } from '../../../../src/engine/worlds'
import { address, findWorld, helmets, hz, statuses, type Index, type Row } from './model'

// These vector views sample committed frames. All animation and lighting
// depend on the observed world's time, including when the editor is hidden.
function Helm({ helm, enemy = false }: { helm: number; enemy?: boolean }) {
  const face = enemy ? '#96796c' : '#a2bdc7',
    shine = enemy ? '#c39c7c' : '#f5f4df',
    trim = enemy ? '#d1784c' : '#ffcd71'
  return (
    <g>
      {helm === 1 && (
        <path fill="#dd6445" d="M-12 -30 Q-19 -47 -35 -43 L-55 -18 L-45 -50 L-25 -61 L-5 -56 L4 -30Z" />
      )}
      <path fill={face} d="M-31 -14 L-25 -32 L-4 -40 L19 -34 L31 -15 L30 9 L10 19 L-20 14 L-32 3Z" />
      <path fill={shine} d="M-28 -20 L-24 -30 L-5 -38 L18 -32 L28 -19 L10 -23Z" />
      <path fill="#172535" d="M-23 -13 H32 L27 9 L6 16 L-19 8Z" />
      <path fill={face} d="M-18 -3 L9 -10 L31 -4 L28 10 L10 22 L-18 13Z" />
      <path fill={shine} opacity=".72" d="M9 -10 L31 -4 L28 10 L10 22Z" />
      <path stroke="#22303a" strokeWidth="3" d="M-10 1v8 M-3 0v11 M4 -2v14 M17 -2v14 M23 0v8" />
      <path fill={trim} d="M-34 -17 L8 -22 L34 -16 L33 -11 L14 -14 L10 -1 L5 -14 L-32 -11Z" />
      <path fill={enemy ? '#ee6446' : '#29c8bd'} d="M9 -29 L15 -20 L10 -13 L4 -20Z" />
      {helm === 2 && (
        <path
          fill={trim}
          d="M-27 -13 L-46 -22 L-54 -54 L-35 -37 L-38 -50 L-19 -24Z M27 -16 L43 -26 L49 -51 L34 -37 L34 -48 L21 -25Z"
        />
      )}
      {helm === 3 && (
        <path
          fill={trim}
          d="M-24 -10 L-42 -26 L-43 -56 L-33 -35 L-19 -27Z M26 -12 L44 -26 L45 -56 L34 -35 L19 -26Z"
        />
      )}
    </g>
  )
}

function Knight({
  helm,
  t,
  walk = false,
  enemy = false,
}: {
  helm: number
  t: number
  walk?: boolean
  enemy?: boolean
}) {
  const side = enemy ? -1 : 1
  const wave = Math.sin(t * Math.PI * 2.1),
    stride = walk ? wave : 0
  const beat = Math.pow(Math.max(0, Math.cos((t - (enemy ? 0.35 : 0)) * Math.PI)), 16)
  const lift = walk ? -Math.abs(wave) * 4 : Math.sin(t * 3) * 1.8
  const metal = enemy ? '#8f6a60' : '#b0ccd1',
    shadow = enemy ? '#593c3a' : '#557488'
  const trim = enemy ? '#c7754b' : '#ffcb72',
    cloth = enemy ? '#853c39' : '#107875'
  return (
    <g transform={'scale(' + side + ' 1)'}>
      <ellipse rx="58" ry="11" fill="#0b1627" opacity=".37" />
      <path
        fill={cloth}
        d={'M-21 -112 L-44 -91 L' + (-60 + stride * 7) + ' -29 L-23 -36 L6 -19 L18 -94Z'}
      />
      {[-1, 1].map((s) => (
        <g
          key={s}
          transform={'translate(' + s * (17 + 13 * stride) + ' ' + -Math.max(0, s * stride) * 16 + ')'}
        >
          <path d="M-10 -57 H11 L9 0 H-9Z" fill="#222c3a" />
          <path d="M-14 -43 L2 -49 L14 -39 L10 -26 L-11 -23Z" fill={metal} />
          <path d="M-11 -22 L11 -25 L15 -11 L22 -6 L21 0 H-13Z" fill={shadow} />
          <path d="M-11 -23 L12 -26 L12 -21 L-10 -18Z" fill={trim} />
        </g>
      ))}
      <g transform={'translate(' + (walk ? 0 : beat * 7) + ' ' + lift + ')'}>
        <path d="M-28 -110 L30 -109 L35 -84 L24 -61 H-22 L-35 -87Z" fill={shadow} />
        <path d="M-23 -111 L24 -111 L34 -94 L8 -76 L-28 -89Z" fill={metal} />
        <path d="M-22 -108 L25 -110 L14 -99 L-10 -99Z" fill={trim} />
        <path d="M-24 -72 H26 L22 -55 L-26 -57Z" fill="#302630" />
        <rect x="0" y="-72" width="17" height="14" rx="2" fill={trim} />
        <g transform="translate(0 -125)">
          <Helm helm={helm} enemy={enemy} />
        </g>
        <path
          fill={cloth}
          stroke={trim}
          strokeWidth="4"
          d="M18 -89 L48 -110 L78 -95 L72 -52 L54 -28 L28 -43Z"
        />
        <path fill={trim} d="M33 -82 L46 -74 L51 -96 L58 -76 L70 -87 L52 -51Z" />
        <path
          fill={metal}
          stroke={trim}
          strokeWidth="3"
          d="M-22 -101 L-40 -105 L-55 -93 L-54 -80 L-30 -76Z"
        />
        <g
          transform={
            'translate(' +
            (-37 - 9 * stride) +
            ' -56) rotate(' +
            (walk ? -8 + stride * 12 : 20 + beat * 85) +
            ')'
          }
        >
          <path d="M-6 -14 L-5 -79 L0 -95 L6 -75 L5 -14Z" fill="#fbf4d9" />
          <path d="M0 -95 L6 -75 L5 -14 L0 -14Z" fill={shadow} />
          <path d="M-18 -20 L0 -16 L18 -21 L15 -11 L3 -9 L4 17 H-4 L-4 -9 L-16 -11Z" fill={trim} />
          <circle r="10" fill="#573b30" />
        </g>
      </g>
    </g>
  )
}

function Scene({ row, plan }: { row: Row; plan: boolean }) {
  const sky = useId()
  const t = row.time,
    v = row.values,
    battle = row.definition === 'battle',
    menu = row.definition === 'menu'
  const helm = v['Knight.helm'] ?? v['Rack.helm']
  return (
    <svg
      className="mw-scene"
      viewBox={battle || menu ? '0 0 480 360' : '70 0 340 360'}
      aria-label={plan ? '위에서 본 배치' : '월드 장면'}
      role="img"
    >
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#233753" />
          <stop offset=".55" stopColor="#f4ba83" />
          <stop offset="1" stopColor="#5a4951" />
        </linearGradient>
      </defs>
      {plan ? (
        <g transform="translate(240 180)">
          {Array.from({ length: 5 }, (_, i) => (
            <circle key={i} r={27 * (i + 1)} fill="none" stroke="#8abab644" />
          ))}
          {Array.from({ length: 24 }, (_, i) => (
            <path key={i} transform={'rotate(' + i * 15 + ')'} d="M0 -135v6" stroke="#9ed7c3" />
          ))}
          {Array.from({ length: battle ? 2 : 1 }, (_, i) => {
            const x = battle ? (i ? 1 : -1) * (63 - 22 * Math.cos(t * 3 + i * Math.PI)) : 0
            const tint = i ? '#fb9d7e' : '#88e4c5'
            return (
              <g key={i} transform={'translate(' + x + ' 0)'}>
                <circle r="31" fill={tint} opacity=".18" />
                <circle r="22" fill="#182834" stroke={tint} />
                <text textAnchor="middle" y="5" fontSize="14" fill={tint}>
                  {battle ? v[i ? 'Knight.foe' : 'Knight.hp'] : helm}
                </text>
                <text y="54" fill="#eeeee7" textAnchor="middle">
                  {battle ? (i ? '상대' : '수호 기사') : helmets[helm]}
                </text>
              </g>
            )
          })}
        </g>
      ) : battle ? (
        <g>
          <rect x="-450" y="-350" width="1380" height="880" fill={'url(#' + sky + ')'} />
          <circle cx="299" cy="100" r="36" fill="#ffe9bb" />
          <path
            fill="#ba8f7b"
            d="M-450 165 L50 112 L124 174 L201 87 L258 145 L300 117 L330 157 L438 55 L600 152 L950 148 V290 H-450Z"
          />
          <path
            fill="#7a6869"
            d="M-450 155 L40 115 L160 190 L228 130 L336 172 L405 116 L500 170 L939 199 V260H-450Z"
          />
          {[
            [-9, 64],
            [51, 113],
            [380, 126],
            [416, 79],
            [486, 105],
          ].map(([x, y]) => (
            <g key={x} transform={'translate(' + x + ' ' + y + ')'} fill="#52515c">
              <rect width="56" height="185" />
              <path d="M-6 0L28 -71 62 0Z" fill="#394355" />
              <path d="M11 0H23V165H11Z" fill="#dcae88" opacity=".48" />
              <path d="M30 29V12H38V29Z" fill="#232536" />
            </g>
          ))}
          <path d="M-400 211H900V580H-400Z" fill="#594851" />
          <ellipse cx="240" cy="294" rx="317" ry="76" stroke="#cd9761" strokeWidth="5" fill="#a37b64" />
          <ellipse cx="240" cy="294" rx="250" ry="61" stroke="#efbc78" fill="none" />
          <g transform="translate(240 294) scale(1 .25)">
            {Array.from({ length: 12 }, (_, i) => (
              <path
                key={i}
                transform={'rotate(' + i * 30 + ')'}
                d="M-18 30L0 193 18 30Z"
                fill="#503945"
                opacity=".5"
              />
            ))}
          </g>
          {[0, 1].map((i) => (
            <g key={i} transform={'translate(' + (i ? 346 : 134) + ' 274)'}>
              <Knight t={t} helm={i ? 3 : helm} enemy={!!i} />
              <g transform="translate(-60 -225)">
                <rect width="120" height="7" fill="#243242" />
                <rect
                  width={1.2 * Math.max(0, v[i ? 'Knight.foe' : 'Knight.hp'])}
                  height="7"
                  fill={i ? '#ef9979' : '#71ddba'}
                />
                <text x="60" y="-9" textAnchor="middle" fill="#fff8e9" fontSize="16" fontWeight="600">
                  {v[i ? 'Knight.foe' : 'Knight.hp']} HP
                </text>
              </g>
            </g>
          ))}
        </g>
      ) : menu ? (
        <g>
          {[1, 2, 3].map((n) => (
            <g key={n} transform={'translate(' + (96 + (n - 1) * 144) + ' 182)'}>
              <rect
                x="-62"
                y="-90"
                width="124"
                height="180"
                rx="12"
                fill={n === helm ? '#584829' : '#172632'}
                stroke={n === helm ? '#ffd082' : '#526471'}
              />
              <Helm helm={n} />
              <text textAnchor="middle" y="60" fontSize="16" fill="#eae8df">
                {helmets[n]}
              </text>
            </g>
          ))}
        </g>
      ) : (
        <g>
          <g transform="translate(240 167)" fill="none" stroke="#f0c87b66">
            <circle r="125" />
            <circle r="116" />
            <path d="M0 -142L142 0 0 142 -142 0Z" />
            {Array.from({ length: 12 }, (_, i) => (
              <path key={i} transform={'rotate(' + i * 30 + ')'} d="M0 -125v-12" />
            ))}
          </g>
          <ellipse cx="240" cy="318" rx="129" ry="28" fill="#061927" />
          <ellipse cx="240" cy="307" rx="129" ry="28" fill="#375760" stroke="#efbc78" strokeWidth="2" />
          <g transform="translate(240 303) scale(1.38)">
            <Knight helm={helm} t={t} walk />
          </g>
        </g>
      )}
    </svg>
  )
}
export function Viewport({
  index,
  frame,
  pinned,
  active,
  select,
}: {
  index: Index
  frame: WorldFrame
  pinned: string
  active: boolean
  select: (id: string) => void
}) {
  const row = findWorld(frame, pinned)
  const [plan, setPlan] = useState(false)
  const Camera = plan ? Aperture : Crosshair
  const label = index ? 'B' : 'A'
  return (
    <div
      className="mw-view"
      data-panel={label}
      data-world={pinned}
      data-active={active}
      data-steps={row?.steps}
      data-time={row?.time}
      data-status={row?.status}
    >
      <div className="mw-viewbar">
        <b>{label}</b>
        <select
          aria-label={label + ' 뷰포트 월드'}
          value={row ? pinned : ''}
          onChange={(e) => select(e.target.value)}
        >
          {!row && <option value="">월드 선택</option>}
          {frame.worlds.map((w) => (
            <option key={address(w.handle)}>{address(w.handle)}</option>
          ))}
        </select>
        {row && <span>{hz(frame, row)} Hz</span>}
        <button
          className="button"
          aria-pressed={plan}
          title={plan ? '장면 보기' : '위에서 보기'}
          aria-label={label + ' 카메라 전환'}
          onClick={() => setPlan(!plan)}
        >
          <Camera />
        </button>
      </div>
      <button
        className="mw-screen"
        aria-label={label + ' 뷰포트 선택'}
        disabled={!row}
        onClick={() => select(pinned)}
      >
        {row ? (
          <Scene row={row} plan={plan} />
        ) : (
          <span>
            <Unplug />
            {pinned || '월드 없음'}
            <br />
            관찰할 월드를 선택하세요.
          </span>
        )}
      </button>
      {row && (
        <div className="mw-viewinfo">
          <span className={'mw-' + row.status}>{statuses[row.status]}</span>
          <time>{row.time.toFixed(3)} s</time>
          <span>{row.steps} 틱</span>
        </div>
      )}
    </div>
  )
}
