# Everlight 반응형 컨텍스트와 로컬라이징

[피처 목록](../README.md) · [SDK 예제](api.ko.md) · [CLI와 편집기](tools.ko.md) · [검증 결과와 재현 명령](verification.ko.md) · [성능 측정](measurements.ko.md) · [진행 기록](../../implementation/reactive-context-progress.ko.md)

**한 게임의 철검 수량을 세 화면에서 공유한다.** 언어·테마·글자 크기·음성·자막은 화면마다 다르게 설정할 수 있다. 화면 하나의 언어를 바꾸는 동안 다른 화면은 계속 같은 게임을 보여 준다.

## 직접 실행하기

Node.js 24와 저장소 의존성이 준비된 루트에서 실행한 뒤 `artifacts/reactive-context/demo/index.html`을 브라우저로 연다. 서버가 필요 없는 단일 HTML이다. 같은 폴더의 `context.json`은 CLI와 편집기에서 열 수 있다.

```sh
npm run demo:context
```

macOS에서는 기본적으로 로컬 음성을 합성한다. 다른 환경에서는 직접 준비한 다섯 WAV 파일의 폴더를 `VOICE_DIR`로 지정하거나 `npm run demo:context -- --text-only`로 자막만 확인한다. [자산 출처와 실행 조건](../../../examples/reactive-context/README.md)을 먼저 확인한다.

| 화면과 범위 | 초기 설정 | 아이템 · 장착 버튼 | 상단 **−** 한 번 |
| --- | --- | --- | --- |
| 플레이 · `play` | 한국어 · 어둡게 · 16px | 철검 · 장착 | 남은 아이템 2개 → 남은 아이템 1개 |
| 미리보기 1 · `previewEn` | 영어 · 밝게 · 16px | Iron Sword · Equip | 2 items left → 1 item left |
| 미리보기 2 · `previewJa` | 일본어 · 어둡게 · 20px | 鉄の剣 · 装備 | 残り2個 → 残り1個 |

1. **미리보기 2**의 조절 버튼에서 English·밝게·150%를 고르고 **한 번에 적용**한다. 이 화면만 24px로 한 번 배치된다. 다른 두 범위의 평가·배치 증가량은 0이다.
2. **일시정지** 후 플레이 화면의 표시 언어를 바꾼다. 문구·버튼 이름·입력 영역은 함께 갱신된다. 게임을 다시 시작한 뒤 장착 버튼을 한 번 누르면 `equip` 한 건이 전달된다.
3. 표시 언어·음성 언어·자막 언어를 서로 다르게 설정한다. 이미 재생 중인 발화는 끝까지 들리고 다음 발화부터 새 언어가 적용된다.

이 실행 예제에서는 세 장착 버튼이 같은 게임에 연결된다. 편집기 **도구 추가 → 컨텍스트 · 번역**은 저장한 표본을 별도 사본에서 검사하며 게임 명령을 보내지 않는다.

## 소유권과 실행 흐름

1. [게임과 수량 질의](../../../examples/reactive-context/inventory.ts)가 `Forge` 레코드에서 `iron_sword`를 센다. 질의 하나의 구독이 확정 수량을 게임 범위 입력에 전달한다.
2. [범위 실행기](../../../src/engine/context/runtime.ts)는 가장 가까운 로컬 지정을 찾는다. 값과 공급자를 따로 추적하므로 어두운 테마를 그대로 고정해도 다음 부모 변경에서 제외된다. [평가 그래프](../../../src/engine/context/graph.ts)는 활성 분기가 읽은 값이 바뀔 때 해당 파생식을 다시 계산한다.
3. [추출기](../../../src/engine/localization/extract.ts)가 [의미 있는 원문](../../../examples/reactive-context/source.ts)과 [번역 이력](../../../examples/reactive-context/catalog.json)을 연결한다. [화면 선언](../../../examples/reactive-context/declaration.ts)은 이름·수량 문구·장착 레이블에 같은 카탈로그 연산을 사용한다.
4. [자원 전환](../../../src/engine/context/transitions.ts)이 글꼴·이미지·음성을 준비하고 확정 직전 값과 화면 수명을 다시 확인한다. [화면 바인딩](../../../src/engine/ui/presentation.ts)과 [Canvas](../../../src/game-ui/canvas.ts)가 같은 프레임에서 표시와 접근성 이름을 갱신한다.
5. [서버 설정](../../../src/engine/network/context.ts)은 권한이 있는 숫자 입력을 기존 게임 이벤트와 복제 열로 변환한다. 언어와 배율은 로컬 프로필에 남는다. [저장·복원 시험](../../../tests/context-network.test.ts)은 틱 직전과 직후에 저장한 두 경우를 연속 실행과 비교한다.

## 공개 범위와 설계 후보

| 필요한 작업 | 구현 진입점 | 사용 예와 검증 |
| --- | --- | --- |
| 선언 연결·스코프·트랜잭션·자원 | `everlight-engine/context` | [독립 실행 가능한 네 예제](api.ko.md) |
| 원문 수집·버전·번역·문법·대체 | `everlight-engine/localization` | [수집과 대체 규칙](localization.ko.md) · [카탈로그 시험](../../../tests/context-localization.test.ts) |
| 기존 문자열 UI와 반응형 화면 | `everlight-engine/ui` | [인벤토리 인수 시험](../../../tests/context-inventory.test.ts) · [Impact 대조](../../../tests/context-impact.test.ts) |
| 미리보기·의존성·번역 시트 | `everlight-engine/context-tools` | [실행한 CLI 명령과 JSON 응답](tools.ko.md) · [편집기 시험](../../../packages/editor/tests/context.mjs) |
| 선언·프로필·복제·재생 계약 | `everlight-engine/schemas`, `everlight-engine/network` | [계약 10종](../../../tests/context-schemas.mjs) · [JSON·YAML 편집](../../../tests/context-authoring.test.ts) |

[실행 규약](design.ko.md)과 [개발 명세](development.ko.md)는 처음 세운 기준을 설명한다. [24장 제안서](proposal.ko.md)의 내장 설정 12개 분야 전체, 별도 패키지 분할, 헌법 개정과 예시 성능 수치는 장기 검토 대상이다. 실제 호출법은 [API 안내서](api.ko.md), 소요 시간과 비용은 [실측 기록](measurements.ko.md)을 기준으로 한다.

## 반복 검사

```sh
npm run test:context
npm run test:context:browser
npm run bench:context
node --import tsx --test packages/cli/tests/context.test.ts
npm --prefix packages/editor run build
PRODUCTION=1 npm --prefix packages/editor run test:context
```

브라우저 검사에는 실제 음성 클립과 Chrome이 필요하다. 실행 환경과 출력 경로는 [예제 안내](../../../examples/reactive-context/README.md)에 있다. [단계별 인수 명세](development.ko.md) · [Persistent 개발 프롬프트](../../reactive-context-development-prompt.ko.md) · [진행 기록](../../implementation/reactive-context-progress.ko.md) · [설계 헌법](../../../rule/constitution.md)
