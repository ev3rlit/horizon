# Everlight UI Demo

[단일 HTML](UIDemo.html) · [화면별 검증표](verification.ko.md) · [게임 기획](../../docs/features/ui/demo/README.md)

`UIDemo.html`을 내려받아 가로 화면으로 브라우저에서 직접 엽니다. 로컬 파일에서 진행 상황을 저장하려면 같은 브라우저 프로필과 경로를 사용하세요. 서버나 로그인은 필요 없습니다.

## UI 캔버스에서 디자인 비교하기

타이틀 오른쪽 위 **UI 캔버스**를 선택하거나 [캔버스 바로가기](UIDemo.html#canvas)를 엽니다. Everlight 에디터의 [공용 공간 캔버스](../../packages/editor/src/ui/Layout.tsx)를 데모에 넣었습니다. 로비와 대원 상세를 조작하면서 아래의 출격·능력치·버튼 상태 예시를 함께 볼 수 있습니다.

1. 로비 제목 옆 **복제**를 누릅니다. 새 로비의 제목을 끌어 빈 곳에 놓고 자물쇠로 **원본 디자인 고정**을 켭니다. 두 화면을 한눈에 보려면 **전체 보기**를 누릅니다.
2. 강조색과 모서리를 바꿉니다. 이어서 출격을 **전광판**, 능력치를 **분할형**, 버튼을 **윤곽선**으로 바꿉니다. 고정한 로비의 승차권은 유지됩니다. 각 로비에서 출격을 눌러 같은 역으로 가는지 확인하세요.
3. **추가**에서 대원 목록이나 초상을 꺼냅니다. 화면과 단일 컴포넌트를 자유롭게 섞어 배치할 수 있습니다. 배경 드래그로 이동하고 휠이나 배율 버튼으로 확대합니다. 제목에 포커스를 두고 방향키로도 옮길 수 있습니다. Shift를 누르면 더 크게 이동합니다.
4. **게임에 적용**을 누른 뒤 새 게임이나 이어하기를 선택합니다. 왼쪽 위 화살표로 나가면 디자인 변경을 버립니다. 기존 디자인으로 돌아갈 때는 **디자인 초기화** 후 **게임에 적용**을 누릅니다. **기본 배치 복원**은 캔버스 배치만 바꿉니다.

**디자인 설정**도 이동·복제·제거할 수 있습니다. 닫았다면 **추가 → 디자인 설정**으로 다시 엽니다. 오른쪽 아래 모서리를 끌어 도구 크기를 바꾸거나 Shift를 누른 채 배경을 드래그해 여러 도구를 선택하고 묶을 수 있습니다. 상단의 화살표로 배치 실행 취소와 다시 실행을 할 수 있습니다. 마지막 도구 한 개는 유지됩니다.

배치와 고정 상태는 공용 `everlight.editor` v2 형식으로 `everlight.uidemo.canvas.v2`에 변경 시 저장합니다. 이전 `everlight.uidemo.canvas.v1`만 있으면 위치와 고정 상태를 읽어 새 형식에 옮기며 이전 기록은 보존합니다. 적용한 디자인은 `everlight.uidemo.design.v1`에 저장합니다. 화면마다 별도 세션이 있어 한 화면에서 대표 대원을 지정해도 다른 화면과 게임 저장본에 영향을 주지 않습니다. 복제한 화면은 해당 예시의 시작 상태로 열립니다. 새로고침하면 미리보기 진행과 미적용 디자인은 초기화됩니다.

## 첫 배달

1. 새 게임을 누르고 우편함에서 빨간 우산의 의뢰를 읽습니다. 첨부는 따로 받을 수 있습니다.
2. 홈 → 출격 → 유리 부두 → 편성하기 → 출격 준비 → 출격 확정을 선택합니다. 편성 카드에서 교체 대원을 고르거나 두 카드를 끌어서 바꿉니다.
3. 기본 공격은 자동입니다. 광역 충격까지 2초 미만일 때 단비의 **우산 아래**를 쓰세요. 자동 스킬을 켜도 직접 먼저 쓸 수 있습니다. 너무 일찍 쓰면 충격 전에 효과가 끝납니다.
4. 첫 배달 뒤 대원 → 여울 → 레벨 업에서 부족한 잉크의 획득처를 열고 1-2 파도 우체국을 다녀오세요. 결과에서 **육성으로 복귀**를 누르면 여울과 목표 레벨이 유지됩니다.
5. 두 노선의 세 역을 각각 통과하고 새벽 종점에서 마지막 답장을 엽니다. 승차권은 노선도의 무료 훈련에서, 초대장은 유리 부두 반복 배달에서 얻습니다. 첫 모집은 미보유 대원 보장이고 중복 인장 2개로 상점에서 원하는 대원을 영입합니다.

## 로비와 대원 상세

- 왼쪽에서 우편함·임무·상점으로 바로 갈 수 있습니다. 오른쪽 위 메뉴에는 게시판·가방·출석·이벤트도 있습니다. 출격 승차권에는 다음 역과 여섯 역의 진행도가 표시됩니다. 선택하면 노선도에서 해당 챕터와 역이 선택됩니다.
- 로비에서 인물이나 대사를 누르면 대화합니다. 대사 위 **이름표**를 누르면 대표 대원의 상세가 열립니다. **대원** 버튼으로 전체 목록을 거쳐 들어갈 수도 있습니다.
- 상세 하단의 초상과 화살표로 보유 대원을 바꾸고 전투 능력치, 장비 수, 스킬 효과를 확인하세요. 레벨 상한에 도달하면 돌파가 강조됩니다. **대표 지정**은 즉시 저장됩니다. 국장 프로필에서도 대표를 바꿀 수 있습니다.

기본 언어는 한국어입니다. 설정의 English는 주요 메뉴와 화면 제목을 전환합니다. 편지와 게임 본문은 한국어입니다.

| 입력 | 조작 |
| --- | --- |
| 터치·마우스 | 카드나 버튼 선택, 수량과 목표 조절 |
| 키보드 | Tab 또는 방향키로 이동, Enter·Space로 선택, Esc로 뒤로 또는 전투 정지, 1~3으로 스킬 |
| 표준 게임패드 | 방향 패드로 이동, A 선택, B 뒤로. 텍스트 편집에는 키보드를 사용합니다. |

## 저장과 복구

- 로컬 슬롯은 `everlight.uidemo.v1`과 `everlight.uidemo.v1.settings`입니다. 입력 확정과 전투 0.25초 틱, 페이지를 떠날 때 저장합니다. 저장 제한이 있는 환경에서는 경고가 표시됩니다.
- 이어하기는 저장된 페이지와 전투 틱을 복구합니다. 전투는 최대 30초의 확정 스킬 명령을 재생합니다. 보상과 모집은 연출 전에 확정합니다. 확인 창, 미적용 설정, 임시 포커스 핸들과 알림은 복구하지 않습니다.
- 저장을 읽지 못하면 원본을 남깁니다. 새 게임으로 기존 기록을 교체할 때 별도 확인이 필요합니다. 출석과 이벤트 기준은 기기의 UTC 시각입니다.
- 정지는 게임 시간만 멈춥니다. 정지 중 설정에서 나와도 **재개**를 눌러야 다시 진행합니다. 퇴장·패배는 보상이 없고 이미 사용한 승차권은 반환하지 않습니다.

## 개발과 재현

저장소 루트에서 Node.js 24와 npm을 사용합니다. 플레이 검증은 설치된 Google Chrome을 Playwright로 구동합니다.

```sh
npm ci
npm --prefix examples/uidemo ci
npm run check
npm run test:ui
npm run test:gameplay
npm run test:consumer
npm --prefix examples/uidemo test
mkdir -p artifacts
out="$(mktemp -d "$PWD/artifacts/uidemo.XXXXXXXX")"
GAME_OUT="$out" npm --prefix examples/uidemo run build
GAME_HTML="$out/UIDemo.html" GAME_OUTPUT="$out/runs" npm --prefix examples/uidemo run smoke
node examples/uidemo/measure.mjs
cmp "$out/UIDemo.html" examples/uidemo/UIDemo.html
```

`npm --prefix examples/uidemo run dev`로 [개발 서버](http://127.0.0.1:5190/)를 엽니다. 위 오프라인 검증을 마친 터미널에서 아래 명령으로 키보드 여정과 로비 및 대원 상세의 계산된 스타일을 비교합니다.

```sh
DEMO_URL=http://127.0.0.1:5190 GAME_OUTPUT="$out/dev" npm --prefix examples/uidemo run smoke
```

빌드 폴더에는 사이트, 단일 HTML, THIRD-PARTY-NOTICES.txt가 생깁니다. 원화는 내장 이미지 생성 도구로 만든 미니멀 아니메 일러스트입니다. [프롬프트](art/prompts.json)와 [출처](art/NOTICES.txt)를 함께 제공합니다. 캐릭터와 전투용 SD 시트는 투명 WebP로 분리했습니다. [여울의 로비 원화](art/salute.webp)는 기존 전신 디자인을 바탕으로 제작했습니다. 효과음은 Web Audio로 합성하고 글꼴은 Cinzel, IBM Plex Mono와 기기의 한글 글꼴을 사용합니다. HTML의 licenses 템플릿에 이용 허락문이 들어 있습니다.

## 구현 경계

- 공용 [UI API](../../packages/engine/src/ui/navigation.ts)는 화면 인스턴스, 표시 순서, 시계 보류, 일회성 확인, 세대별 구독과 클립 공간 투영을 제공합니다. React DOM은 에디터와 데모에서 사용하며 Tailwind 3은 데모에 연결합니다.
- [프로젝트 도구 등록](../../packages/editor/PANELS.ko.md#프로젝트-도구-등록)의 공개 진입점을 사용합니다. [Board.tsx](ui/canvas/Board.tsx)는 화면 3종, 컴포넌트 예시 4종과 디자인 설정을 등록합니다. 이동·확대·그룹화·배치 이력은 공용 에디터에서 처리합니다.
- [모델](model.ts), [경제](economy.ts), [수집](collection.ts)은 Zod 저장 규격과 게임 규칙을 소유합니다. [전투](combat.ts)는 GAS 정의와 대상 질의, 명령 기록을 결합합니다. [호스트](ui/app/host.ts)가 브라우저 입력, 오디오, 저장, UI 시간을 맡습니다.
- [통합 시험](integration.test.mjs)은 Saltwake의 실제 견적·예측·주문과 이 데모의 상점에 같은 확인 함수를 사용합니다. Saltwake 실행 화면은 변경하지 않았습니다.

### 프로젝트의 토큰과 컴포넌트 바꾸기

UI 내부의 의존 방향은 `canvas → app → pages → widgets → features → entities → shared`입니다. 중간 단계를 건너뛰어 아래 모듈을 사용할 수 있습니다. [구조 시험](ui.test.ts)은 정적 import와 재내보내기의 역방향 참조, 페이지 사이의 직접 참조를 검사합니다.

| 수정하려는 대상 | 시작 파일 |
| --- | --- |
| 버튼 상태와 DOM 속성 | [shared/Button.tsx](ui/shared/Button.tsx) |
| 프로젝트 토큰, 교체 가능한 컴포넌트와 표시용 입력 | [entities/design.tsx](ui/entities/design.tsx), [entities/signage.tsx](ui/entities/signage.tsx) |
| 현재 세션에서만 행동 실행, 포커스와 이동 | [features/actions.tsx](ui/features/actions.tsx) |
| 다음 역 계산과 출격 동작, 대원 전환 | [widgets/Dispatch.tsx](ui/widgets/Dispatch.tsx), [widgets/CrewStrip.tsx](ui/widgets/CrewStrip.tsx) |
| 화면 구성과 등록 | [pages/lobby.tsx](ui/pages/lobby.tsx), [pages/dossier.tsx](ui/pages/dossier.tsx), [app/Game.tsx](ui/app/Game.tsx) |
| 게임과 미리보기의 공통 디자인 조합 | [app/project.ts](ui/app/project.ts) |
| 추가 메뉴에 노출할 예시, 크기, 시작 화면 | [canvas/catalog.tsx](ui/canvas/catalog.tsx) |

예를 들어 `ui/app/mailDesign.tsx`에 아래 디자인을 만들고 `project.ts`에서 가져와 `resolveDesign`의 기본값을 `base: Design = mailDesign`으로 바꿀 수 있습니다. Tailwind 유틸리티와 CSS 변수를 한 컴포넌트 안에서 함께 사용합니다.

```tsx
import { coast, composeDesign } from '../entities/design'
import type { DepartureProps } from '../entities/signage'

function MailLabel({ number, name, english }: DepartureProps) {
  return (
    <span className="flex items-center justify-between bg-[var(--mail-label)] p-4 text-white">
      <strong>{english ? 'Depart' : '출격'}</strong>
      <span>{number} · {name}</span>
    </span>
  )
}

export const mailDesign = composeDesign(
  coast,
  { tokens: { '--mail-label': '#245784' } },
  { components: { Departure: MailLabel } },
)
```

`Departure`는 버튼 내부의 표시만 담당합니다. 같은 위젯이 역 선택과 이동을 계속 처리합니다. `Button` 자체를 교체할 때는 클릭, 비활성 상태, 자식, 클래스, ID, 접근성 및 포커스 속성을 실제 버튼에 전달하세요. `composeDesign`의 결과는 다른 조합의 입력으로 재사용할 수 있습니다.

캔버스의 디자인 설정 도구는 이 데모에서 선택한 두 토큰과 세 컴포넌트를 편집합니다. 코드로 추가한 토큰은 CSS의 `var(--이름)`으로 바로 사용합니다. 새 컴포넌트를 독립 예시로 보여 주려면 `catalog`에 고유 키와 `{ name, size, view }`를 추가하세요. 화면은 같은 카탈로그에서 `screen: true`와 `Play`를 사용합니다. 새 편집값을 저장하려면 `customization`과 `resolveDesign` 및 [패널](ui/canvas/Board.tsx)을 함께 확장합니다.
