import { Children, type ReactNode } from 'react'
import { items, type Item } from '../../content'
import { current, nav, go, popup } from '../../model'
import { useDesign } from '../entities/design'
import { Dot, type ButtonProps } from '../shared/Button'
import { ItemIcon } from '../entities/media'
import { useSession } from './session'
const menuLabels: Record<string, string> = {
  '새 게임': 'New Game',
  이어하기: 'Continue',
  설정: 'Settings',
  대원: 'Crew',
  모집: 'Recruit',
  우편함: 'Mail',
  출격: 'Depart',
  게시판: 'News',
  가방: 'Bag',
  상점: 'Shop',
  임무: 'Missions',
  출석: 'Check in',
  이벤트: 'Event',
  '레벨 업': 'Level up',
  돌파: 'Ascend',
  '스킬 강화': 'Skill',
  '장비 관리': 'Gear',
  호감도: 'Bond',
  저장: 'Save',
  적용: 'Apply',
  취소: 'Cancel',
  확인: 'Confirm',
  닫기: 'Close',
  '기본값 복원': 'Defaults',
  다음: 'Next',
  건너뛰기: 'Skip',
  재개: 'Resume',
  재시작: 'Restart',
  퇴장: 'Exit',
  '역 상세로 복귀': 'Back to station',
  '육성으로 복귀': 'Back to training',
  획득처: 'Sources',
  강화하기: 'Level up',
  '출격 준비': 'Prepare',
  '출격 확정': 'Depart',
  '큰 글자': 'Large text',
  '동작 줄이기': 'Reduce motion',
  '고화질 효과': 'High detail',
}
export function Action({
  doit,
  children,
  className = '',
  label,
  ...props
}: Omit<ButtonProps, 'onClick'> & { doit: () => void; label?: string }) {
  const { s, act } = useSession()
  const { Button } = useDesign().components
  const owner = nav.top(s.h)
  return (
    <Button
      {...props}
      aria-label={label}
      data-key={props.id ?? label ?? (typeof children === 'string' ? children : undefined)}
      className={className}
      onClick={() => {
        if (owner === nav.top(s.h)) {
          owner.focus = props.id ?? label ?? (typeof children === 'string' ? children : owner.focus)
          act(doit)
        }
      }}
    >
      {s.g.settings.english
        ? Children.map(children, (child) =>
            typeof child === 'string' ? (menuLabels[child.trim()] ?? child) : child,
          )
        : children}
    </Button>
  )
}
export function Link({
  to,
  children,
  cls = '',
  dot = false,
}: {
  to: number
  children: ReactNode
  cls?: string
  dot?: boolean
}) {
  const { s } = useSession()
  return (
    <Action id={'to' + to} className={cls} doit={() => go(s, to)}>
      {children}
      {dot && <Dot />}
    </Action>
  )
}
export function Tabs({ list, dots = [] }: { list: string[]; dots?: boolean[] }) {
  const { s } = useSession()
  const r = current(s)
  return (
    <div className="tabs">
      {list.map((x, i) => (
        <Action
          key={x}
          id={'tab' + i}
          variant={(r.tab ?? 0) === i ? 'selected' : 'normal'}
          doit={() => {
            r.tab = i
          }}
        >
          {x}
          {dots[i] && <Dot />}
        </Action>
      ))}
    </div>
  )
}
export function Resource({ item }: { item: Item }) {
  const { s } = useSession()
  return (
    <Action label={items[item]} className="resource" doit={() => popup(s, 3, { item })}>
      <ItemIcon item={item} />
      {s.g.bag[item]}
    </Action>
  )
}
