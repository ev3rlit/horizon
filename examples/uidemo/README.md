# Everlight UI Demo

[단일 HTML](UIDemo.html) · [화면별 검증표](verification.ko.md) · [게임 기획](../../docs/features/ui/demo/README.md)

`UIDemo.html`을 내려받아 가로 화면으로 브라우저에서 직접 엽니다. 로컬 파일에서 진행 상황을 저장하려면 같은 브라우저 프로필과 경로를 사용하세요. 서버나 로그인은 필요 없습니다.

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

- 공용 [UI API](../../src/engine/ui/navigation.ts)는 화면 인스턴스, 표시 순서, 시계 보류, 일회성 확인, 세대별 구독과 클립 공간 투영을 제공합니다. React DOM과 Tailwind 3은 예제에만 연결합니다.
- [모델](model.ts), [경제](economy.ts), [수집](collection.ts)은 Zod 저장 규격과 게임 규칙을 소유합니다. [전투](combat.ts)는 GAS 정의와 대상 질의, 명령 기록을 결합합니다. [호스트](host.tsx)가 브라우저 입력, 오디오, 저장, UI 시간을 맡습니다.
- [통합 시험](integration.test.mjs)은 Saltwake의 실제 견적·예측·주문과 이 데모의 상점에 같은 확인 함수를 사용합니다. Saltwake 실행 화면은 변경하지 않았습니다.
