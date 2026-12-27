# 웹 UI에서 파운데이션과 제작 도구가 공유하는 것

[01 Ultra 분석](analysis.ko.md) · [v3 제안](proposal.ko.md) · [기존 예제](foundations.ko.md) · [W01~W13](acceptance.ko.md#공통-인수표)

**기본판을 지웠을 때도 사용자가 새 조작과 그 편집기를 함께 만들 수 있는가?** 이 질문을 기준으로 웹의 설계 시스템, 컴포넌트 합성, 입력 처리, 제작 도구를 비교했다. 각 기술의 공개 계약을 읽고 저장소의 코드와 대조했다. 아래 적용안은 [헌법 제14장과 제15.1절](../../../../rules/constitution/README.md)에 따른 추론이다. 새 API나 채택할 라이브러리를 확정하는 단계는 아니다.

## 파운데이션을 쓰는 사람과 만드는 사람

Vercel은 Geist의 색·타이포그래피·글꼴·재질과 컴포넌트를 함께 문서화한다. 색을 고를 때는 배경이 비쳐야 하는 경우와 알파 경계가 겹치는 경우를 보여 주고, 글자를 고를 때는 제목과 버튼에 쓸 수 있는 스타일을 용도와 코드로 제시한다. [Geist](https://vercel.com/geist/introduction), [색 사용 지침](https://vercel.com/geist/colors), [타이포그래피](https://vercel.com/geist/typography)

OpenAI의 공개 ChatGPT 플러그인 UI 지침은 대화에서 시각적 상호작용이 유용한 시점과 표시 방식을 설명한다. 선택적으로 쓸 수 있는 `@openai/apps-sdk-ui`는 Tailwind 기반 스타일, CSS 변수와 접근성을 갖춘 컴포넌트를 제공한다. 비교 범위는 이 공개 지침과 배포 부품까지다. [OpenAI UI 지침](https://developers.openai.com/plugins/concepts/ui-guidelines)

**Everlight에 적용하면** 제작자가 처음 접하는 것은 실제로 조작할 수 있는 부품과 선택 기준이다. 예컨대 밝기를 읽기만 하는 곳, 빠르게 조절하는 곳, 정확한 숫자까지 적는 곳에서 어떤 조합을 쓰는지 보여 준다. 각 예에 초점·오류·비활성 이유, 좁은 화면과 확대 예, 사용 코드와 교체할 수 있는 부분을 붙인다. 사용자가 만든 구간 선택기도 자기 규칙과 예를 같은 방법으로 발행할 수 있어야 한다. 두 회사의 내부 제작 방식이나 외부 확장 권한은 이 자료에서 추정하지 않는다.

## 무엇을 조립하고 어디까지 바꿀 수 있는가

| 공개 기술과 실제 동작 | 제작자가 얻는 자유와 한계 | Everlight에서 필요한 의미 |
| --- | --- | --- |
| React는 `children`으로 구성한 내용을 받는다. 상태는 트리 위치와 타입에 연결되고 `key`의 범위는 부모 안이다. [Props](https://react.dev/learn/passing-props-to-a-component), [상태 보존](https://react.dev/learn/preserving-and-resetting-state) | 프레임 작성자는 안에 들어갈 내용을 몰라도 감쌀 수 있다. 같은 키라도 부모를 옮기거나 타입을 바꾸면 초안이 사라질 수 있다. | 공개한 자리에 호환되는 정의를 채우고 결과를 다시 감싼다. 원본의 부분 키, 반복 항목, 실행별 배치와 입력이 붙잡은 대상의 수명을 구분한다. |
| React의 `useContext`는 가장 가까운 공급자를 따른다. 커스텀 Hook은 상태 로직을 공유하고 호출별 상태는 독립적이다. [Context](https://react.dev/reference/react/useContext), [커스텀 Hook](https://react.dev/learn/reusing-logic-with-custom-hooks) | 한 화면에 두 테마를 쓰거나 동일한 편집 동작을 두 번 만들 수 있다. 같은 Hook을 호출해도 두 편집기가 같은 선택을 보지는 않는다. | 테마는 범위를 지정해 적용한다. 함께 볼 선택은 명시적으로 연결하고 초점·스크롤·미확정 문자열은 배치별로 둔다. |
| `useSyncExternalStore`는 값이 그대로면 같은 불변 스냅샷을 요구한다. Hook 호출 위치에도 제약이 있다. [외부 저장소](https://react.dev/reference/react/useSyncExternalStore), [Hook 규칙](https://react.dev/reference/rules/rules-of-hooks) | 기존 React 앱에 관측값을 넣을 수 있다. 임의의 조건식 안에서 Hook을 호출하는 방식으로 선언을 실행하기 어렵다. | 선언에는 관측할 값과 의존성을 남긴다. React 호스트가 구독을 열고 닫는다. 두 배치의 공유 여부는 공개 범위와 판본까지 확인한다. |
| React Aria는 완성된 Slider와 `useSliderState`·`useSlider`·`useSliderThumb`을 제공한다. 손잡이마다 숨은 범위 입력을 연결할 수 있다. [Slider](https://react-aria.adobe.com/Slider), [Hook 구성](https://react-aria.adobe.com/Slider/useSlider) | 앱은 조절기를 바로 쓰고 제작자는 트랙과 손잡이를 직접 그릴 수 있다. 이름·값·입력의 연결까지 보존해야 한다. | 시각 부품을 바꿀 때 유지할 역할, 값 범위, 조작과 접근 가능한 이름을 검사한다. 동일한 조작에 대한 다른 표현도 이 계약으로 시험한다. |
| Radix의 `asChild`는 자식 요소에 속성과 동작을 전달한다. 자식이 속성이나 참조를 전달하지 않으면 측정이나 조작이 깨질 수 있다. [합성 가이드](https://www.radix-ui.com/primitives/docs/guides/composition) | 자체 버튼에 도구 설명과 대화상자 열기를 결합할 수 있다. 새 요소가 초점을 받지 못하는 경우도 생긴다. | 교체 가능한 부분마다 필요한 기능을 명시한다. 외부 컴포넌트는 연결 검사를 거친 뒤 실제 초점 이동과 입력을 확인한다. 내부 코드를 자동으로 펼칠 수 있다고 가정하지 않는다. |

### 같은 이름의 속성을 합칠 때

React Aria의 `mergeProps`는 이벤트 처리기를 이어 실행하고 클래스·참조·ID에 각각 별도 규칙을 적용한다. Radix의 `Slot`은 자식 처리기를 먼저 실행한다. 이후 처리기가 `defaultPrevented`를 확인하는지에 따라 결과가 달라진다. [React Aria mergeProps](https://react-aria.adobe.com/mergeProps), [Radix Slot](https://www.radix-ui.com/primitives/docs/utilities/slot)

따라서 **무엇을 합치는지에 따라 연산을 고른다.** 설명을 붙이는 동작은 기존 조작과 공존할 수 있다. 두 작성자가 같은 확정 출력에 서로 다른 쓰기를 연결하면 연결 위치 두 곳을 진단하고, 작성자가 교체하거나 순서를 명시한 하나의 동작으로 정의하게 한다. 한 번의 밝기 확정으로 문서와 실제 차량이 동시에 바뀌면 실패다.

같은 문제가 도구 등록에도 있다. [기존 합성 예](foundations/compose.tsx)는 `flow`와 `replacePart`로 규칙을 바꾸고 도구는 객체 전개로 합친다. 두 도구가 모두 `Timeline`이라는 키를 쓰면 뒤의 값만 남는다. [예제 호스트](foundations/workspace.tsx)의 이름 존재 검사로는 어느 도구를 의도했는지 판별할 수 없다. 공개 도구를 조립할 때 정의의 출처와 적용 위치를 유지하고, 이름 충돌 시 명시적 교체와 실수로 가려진 정의를 구별할 이유다.

## 디자인 결정에서 실제 화면까지

| 공개 근거 | 적용 후보와 반례 |
| --- | --- |
| DTCG 2025.10은 토큰의 타입과 별칭을 표현하고, Resolver는 조건에 따라 묶음을 선택해 `resolutionOrder`에서 뒤에 있는 값으로 충돌을 해결한다. 이는 W3C 커뮤니티 그룹 사양이다. [Format](https://www.designtokens.org/tr/2025.10/format/), [Resolver](https://www.designtokens.org/tr/2025.10/resolver/) | 같은 초점 색이 어디서 왔는지 설명할 때 기본값 → 테마 → 도구별 변경과 별칭의 참조 대상을 보존한다. 선택을 되돌리면 상위 값이 다시 드러나야 한다. 별칭 순환·누락·타입 불일치를 경로와 함께 보고한다. 토큰 교환이 필요한 팀에 우선 적용할 수 있다. |
| CSS는 사용자 정의 속성에 순환이 있으면 계산 시 해당 값이 무효가 된다. 컨테이너 쿼리는 조건을 평가할 컨테이너를 고를 수 있다. [CSS 변수](https://www.w3.org/TR/css-variables-1/), [컨테이너 쿼리](https://www.w3.org/TR/css-conditional-5/) | 웹에서는 기존 CSS와 빌드 도구로 해결한다. [현행 예제](web/layout.css)의 22rem 조건을 이용하면 같은 창 안의 HUD와 좁은 패널이 다르게 배치된다. 최종 픽셀만 저장하면 다음 폭에서 선택할 규칙과 원본 참조를 잃는다. |
| React Portal은 React 트리를 따라 Context와 이벤트를 전달한다. 대상 DOM 노드를 바꾸면 내용이 다시 만들어진다. [createPortal](https://react.dev/reference/react-dom/createPortal) | [세 배치 예제](web/placements.tsx)처럼 포털 내부의 실제 요소에도 테마와 크기 조건을 연결한다. 부모의 클릭과 게임 입력 중복, 대상 교체 후 남은 초점을 따로 확인한다. 투영된 DOM 표식으로 실제 표면의 깊이·교점까지 검증할 수는 없다. |

현재 [`compileContexts` 예제](foundations/design/preferences.ts)는 시스템·테마·표시 선택을 검증한다. [`variables`와 `meterWith`](foundations/design/foundation.tsx)는 그 선택에 따른 CSS 값과 접근 가능한 표시를 만들고 [카탈로그](foundations/catalog.tsx)는 `pipe(base, withMeter(other.Meter))`로 표시를 바꾼다. 다른 팀도 같은 공개 `context`와 `result`를 쓸 수 있다. 여기서 `Foundation` 타입과 아홉 가지 색 이름은 예제의 선택이다. 엔진 공통 규격에 넣을 근거는 약하다.

## 같은 입력에서 서로 다른 두 파운데이션이 나오는 과정

[W05 밝기](authoring.ko.md#같은-입력을-서로-다른-작업에-쓰기)와 [W13 구간 선택](acceptance.ko.md#두-산출물의-검증)을 비교하면 재사용할 단위가 드러난다. 아래는 제안한 동작을 검증할 입력이다.

| 연산 | Everlight 조명 편집기 | 사용자 주행 기록 도구 |
| --- | --- | --- |
| 값에 범위·단위와 제약을 붙인다 | 0~100%, 확인된 값 40%. | 기록 안의 시작·끝 인덱스 두 개. 시작이 끝보다 앞서야 한다. |
| 한 값에 여러 표현을 연결한다 | 손잡이와 숫자 입력이 초안 65%를 함께 보여 준다. 입력 중 빈 문자열은 별도로 보관한다. | 두 손잡이에 각각 시작·끝 이름을 붙인다. 화면에는 초 단위를, 비교 결과에는 내구도 차이를 표시한다. |
| 확정 또는 취소한다 | 유효할 때만 65%를 한 번 출력한다. 취소하면 40%로 돌아간다. | 0초와 40초를 고르면 75→40, 차이는 −35다. 취소하면 직전 선택을 유지한다. |
| 출력을 연결하고 재합성한다 | 인스펙터는 문서 변경 한 건, 설정은 한 플레이어의 기본값 저장 한 건, 월드는 차량에 요청 한 건을 각각 연결한다. | 선택만 발행한다. 사용자의 비교 보기와 Everlight 상세 보기가 선택을 함께 읽고, 게임 쓰기는 0건이다. |

세 가지 경계가 구현을 가른다.

1. **초안과 확정.** HTML 범위 입력에는 빈 값을 유지할 수 없다. React Aria는 드래그 중 변경과 손잡이를 놓는 시점을 구별한다. [HTML range](https://html.spec.whatwg.org/multipage/input.html#range-state-%28type=range%29), [React Aria 값 변경](https://react-aria.adobe.com/Slider) 따라서 숫자를 지우고 다시 치는 중에는 원문을 보존하고, 구간 도구에서 손잡이를 놓아도 ‘구간 적용’ 전까지는 초안만 바꾼다.
2. **장치와 의미.** WAI의 슬라이더 지침은 방향키와 Home·End, 여러 손잡이의 고정된 탭 순서, 터치 보조기기 시험을 다룬다. [단일 슬라이더](https://www.w3.org/WAI/ARIA/apg/patterns/slider/), [다중 슬라이더](https://www.w3.org/WAI/ARIA/apg/patterns/slider-multithumb/) 같은 숫자라도 밝기와 시간의 읽기 단위가 다르다. 두 이름·단위·제약과 초점을 검사하고, 포인터와 키보드로 같은 결과를 낼 수 있는지 대조한다.
3. **입력 종료와 쓰기 허용.** 정상 해제와 취소 모두 뒤이어 `lostpointercapture`가 올 수 있다. [Pointer Events](https://www.w3.org/TR/pointerevents3/#implicit-release-of-pointer-capture) 종료를 한 번만 처리하고 적용 직전에 대상 세대·권한·동작 판본을 대조한다. 초안 40→65는 정상 편집이다. 편집 도중 바깥에서 쓰기 대상이나 명령 인자를 교체했다가 되돌리면 이전 입력을 취소한다. [기존 명령 교체 반례](verification.ko.md)에서 관측한 `second` 전송도 0건이어야 한다.

[에디터 필드](../../../../packages/editor/src/ui/ControlField.tsx)와 [범위 검사](../../../../packages/editor/src/panels/controls.ts), [구간 제약](foundations/recording.ts)과 [구간 편집 예제](foundations/replay.tsx)를 출발점으로 삼을 수 있다. 예제는 두 개의 HTML 범위 입력과 별도 확인 버튼을 쓴다. [게임 UI 스키마](../../../../packages/engine/src/ui/schema.ts)의 여섯 종류에는 범위 입력이 없다. 두 구현에 공통인 값 제약과 입력 수명, 편집기의 교체 가능 범위를 공개해 검증할 필요가 있다. 새 기본 연산이 필요한지는 이 조합으로 두 사례를 모두 만들 수 있는지부터 확인한다.

## 제작 환경까지 같은 기반인지 확인하는 방법

Storybook은 `args`에서 컨트롤을 만들고 `argTypes`로 조정한다. 직렬화할 수 있는 선택값을 `mapping`으로 복잡한 렌더링 값에 연결한다. `play`는 그린 뒤의 상호작용을 재현한다. [Controls](https://storybook.js.org/docs/essentials/controls), [Play](https://storybook.js.org/docs/writing-stories/play-function)

**적용 제안**은 한 번 공개한 입력 계약을 편집기·예제·검사에서 함께 쓰는 것이다. 기본 편집기는 범위와 단위로 컨트롤을 고른다. 외부 팀은 같은 자리에 시간축 도구를 연결한다. 저장할 것은 선언의 참조와 판본, 인자, 선택한 변경이다. 호스트는 실제 컴포넌트와 허용한 출력을 열 때 연결한다. 입력을 바꿔 볼 수 있다는 사실만으로 원본의 수정 위치를 알 수는 없다. 위치가 모호할 때는 [원본과 편집 규칙](authoring.ko.md#편집의-원본과-적용)에 따라 읽기와 별도 재정의를 제공한다.

| 대조 시험 | 기대하는 증거 |
| --- | --- |
| 기본판 없이 새 프로젝트에서 구간 선택기와 도구를 만든 뒤 기본판과 다시 합친다. 같은 이름의 도구 충돌도 넣는다. | W02·W04·W13. 내부 가져오기 0건. 선택을 공유해도 두 편집기의 초안은 독립적이다. 충돌하는 두 출처가 드러나며 명시적으로 교체한 결과를 다시 편집할 수 있다. |
| 밝기 편집 중 테마와 폭만 변경한 경우, 명령 교체와 권한 회수, 포인터 취소를 각각 재생한다. | W05·W07. 정상 확정은 연결한 한 곳에 1회, 취소·무효화는 0회다. 초점·값·쓰기 이력과 닫은 뒤 구독 수를 기록한다. |
| 동일한 역할과 조작을 DOM, 투영 표식, 실제 월드 표면에서 시험한다. | W09~W12. 이름·단위·조작 결과와 생략·거절 이유를 비교한다. 실제 GPU의 출력과 가림, 보조기기 사용성은 매체별로 따로 입증한다. |

위 대조 시험은 후속 구현의 검증 제안이다. 이번 분석에서는 공개 문서와 소스를 대조했으며, 실행 근거는 [기존 검증 기록](verification.ko.md)에서 확인할 수 있다.
