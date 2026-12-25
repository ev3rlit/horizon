# SK-00 독립 재현 기록

2026-12-21 · 검증 주체는 이전 엔진 구현에 참여하지 않은 별도 AI 검증자다. 이 기록은 변경 전 확인본을 대상으로 하며 사람 개발자의 재현과 전후 구현 검토는 범위에 포함하지 않았다. 분석 대상과 명령을 넘겨받고 원자료와 기대값을 직접 대조했다. 엔진, 측정기, 기존 테스트는 수정하지 않았다.

## 확인 대상과 환경

- 제공받은 확인본은 `5b2f5e3fdd28214fd2e78f16989e280bfd75993a` 아카이브에 측정 전 미커밋 파일 67개와 시험·측정·비교용 파일 4개를 덧씌운 것이다. 비교용 명세와 기존 기준 원자료도 포함했다. Git 메타데이터가 없는 사본이므로 아카이브의 출처는 제공자 기록에 의존한다. 추가 파일 71개 모두 [입력 목록](manifest.sha256)의 SHA-256에 일치했다. 명세·원자료·잠금 파일·재생 자료는 [별도 해시](references.sha256)에 기록했다.
- 기존 `dist`가 없는 상태에서 코어를 새로 빌드했다. 설치되어 있던 의존성을 심볼릭 링크로 공유했다. 새 설치 및 별도 장비 재현은 검증 범위에서 제외했다. Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15, yaml 2.9.1, zod 4.6.7, 엔진 0.2.0을 사용했다.
- Apple M1 Max, 논리 코어 10개, 메모리 34,359,738,368바이트, Darwin 25.2.0 arm64에서 실행했다. 기준과 같은 호스트다. 측정 중 다른 검증의 고부하 작업은 중단하도록 조율했다. 백그라운드 활동·전력·발열은 통제하거나 별도 계측하지 않았다.

## 재현 절차와 기능 판정

아래 명령은 확인본 루트에서 Node.js 버전을 선택한 뒤 실행했다. 형제 디렉터리 `../review`에 검증용 파일을 두었다. [종료 코드](status.txt)와 [원자료 해시 검증](verified.txt)을 함께 남겼다.

```sh
shasum -a 256 -c ../review/manifest.sha256
npm run build:core
npm run check
npm run test:composition
node --import tsx --test tests/semantic-kernel-*.test.ts
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5 --trace > ../review/expedition.log
node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --trace --json > ../review/cli-inspect.json
node --import tsx packages/cli/src/main.ts explain component Scout.speed -f works/expedition.compose.yaml --json > ../review/cli-explain.json
node ../review/probe.mjs > ../review/probe.json
```

[빌드](build-core.txt)와 [타입 검사](check.txt)가 성공했다. [합성 테스트](test-composition.txt)는 981개, [실험](abc.txt)은 3개 모두 통과했다. 실패·취소·건너뜀·보류는 각각 0개다. 두 명령의 대상은 서로 다르다. 검증용 [추가 검사](probe.mjs)는 빌드된 코어와 CLI 기록을 대조하며 [결과](probe.json)에 정상 동작과 의도적으로 유발한 오류를 구분해 남겼다.

### 독립 대조표

아래 원문 위치는 확인본의 저장소 상대 경로다. 코어 합성 파일의 공통 위치는 `src/engine/composition/`이고 검증 파일은 `tests/`에 있다.

| 영역 | 원문부터 실행까지의 근거 | 실측 동작과 기대한 실패 | 경계 및 판정 |
| --- | --- | --- | --- |
| 게임 언어와 확장 | `docs/guides/language/algebra.ko.md:554`, `docs/guides/language/plugins.ko.md:87` → `composition/algebra.ts:94,163,367`의 버전·옵션과 call → `calculation.ts:109`에서 바인딩. `library.ts:27,109`의 Feature는 조각을 전개한다. `composition-algebra.test.ts:55,79,97`, `composition-plugins.test.ts:188,298` | 기존 gain은 0.5 → 0.4다. 추가 검사에서 `sensor.scale@1(3)`의 결과는 동일 구현을 사용한 객체·JSON·YAML 모두 6이다. 같은 ID와 버전에 3배 함수를 바인딩하면 9다. 등록 누락과 다른 버전은 `operation.missing`, `operation.version`으로 거부하고 무한대 반환은 `operation.contract` 불변식 위반으로 기록했다. | 기존 조각 전개·버전 검사를 재사용한다. 호스트 함수의 구현과 실행 조건을 별도로 고정해야 한다. 생성 선언의 권한 검사만으로 호스트 함수 내부 접근을 격리할 수 없다. |
| EML과 상태 | `docs/features/entity-modeling-language/README.md` → `composition/assembly.ts:184,190`과 `schema.ts:484` → `simulation.ts:209`의 IR → `plan.ts:350,364,1027`의 슬롯·관계·의존성 → `structure.ts:245,251`, `simulation.ts:684,772,805`의 후보 검증·교체. `composition-entity-relations.test.ts:84` | 연결 한 건이 세대 2로 확정됐다. 중복 연결은 `ecs.duplicate`와 `committed=false`를 반환했고 스냅샷을 유지했다. 참조 누락은 `composition.invalid`와 해당 컴포넌트 경로로 보고했다. 빈 엔티티 8,192개는 게임 스키마를 통과했고 8,193개는 거부됐다. | 기존 교체 계약을 재사용한다. `EditReport`는 세대·생성·제거·취소한 대기만 제공한다. 규칙 재사용량은 미보고다. 한도 검사는 문서 스키마에 한정했다. |
| Signal과 단위 | `docs/guides/language/units.ko.md`, `docs/guides/language/signals.ko.md:175` → `src/engine/signals/schema.ts`, `transform.ts:61` → `index.ts:100,137,154`의 주기별 규칙과 원문 대응. `composition-signals.test.ts:93,167,220` | 4 Hz, 진폭 0.5에서 0.5초의 중력은 세 형식 모두 11 m/s²다. 시계 정렬 제거는 `signal.clock`, 단위 변경은 `unit.mismatch`, 좌표계 변경은 `signal.space`다. 잘못된 단위는 `steps[1].from.unit`까지 가리켰다. | 기존 포트와 명시적 변환을 재사용한다. 이미 생성된 쓰기 식에서 `value.args[0]`을 역추적하면 `bindings[0].target`까지만 남는다. 개별 변환과 당시 피연산자 추적은 별도 계약이 필요하다. |
| 공간 필드 | `docs/guides/world/field.ko.md:24,132` → `src/engine/field/index.ts:66`의 격자 해석, `composition/algebra.ts:302,325`의 `sampleAt` → `field.sample` 호출 → 파생값. `composition-sample.test.ts:69,108,156` | Ridge의 점 (5, 2)에서 네 모서리 평균은 1.5 °C다. 좌표계 이름 변경은 컴파일 시 `field.space`, x=11은 실행 시 `field.outside`로 거부됐다. 후자는 스냅샷을 유지했다. | 공간 이름·수평 길이 단위는 좌표 입력에 적용한다. 온도 단위는 필드 값에 속한다. 게임의 파생 슬롯에는 수치가 들어간다. 일반 수치에 좌표계를 강제할 근거는 없다. |
| 실패와 외부 효과 | `docs/guides/language/algebra.ko.md:39,217` → `composition/dsl.ts` 및 `failure-paths.ts` → `simulation.ts:1155,1439,1510`의 확정·전달. `composition-commit.test.ts:54,72,109`, `composition-parallel.test.ts:58` | 병행 거부의 두 원인은 선언 순서대로 남았고 준비한 쓰기는 취소됐다. 순차 실행은 첫 쓰기와 출력 이후 분모 0에서 중단됐다. 이후 별도 구독자 실패에서도 다른 출력은 전달됐다. 값은 1 → 2 → 3, 출력은 두 건이다. `parallel.failed`는 미확정, `math.divideByZero`와 `delivery.failed`는 이 사례에서 확정이다. | 확정 여부와 전달 결과는 구별해야 한다. 실패한 구독자의 식별자와 재전달 기록은 이 오류에 없다. 입력 전체를 다시 실행하면 앞선 확정 효과가 반복될 수 있다. |
| 제작과 관측 | `works/expedition.compose.yaml`, `works/expedition.replay.json` → `works/features.ts:31,53` 옵션·전개 → `scripts/inspect-game.ts:966,983`, `packages/cli/src/component-inspection.ts:41`와 `packages/cli/src/members.ts:380`의 의존성 설명. `packages/editor/PANELS.ko.md:5`의 상태 소유권도 대조했다. | [게임 검사](expedition.txt)와 [CLI](cli-inspect.json)의 변경·출력·효과 기록 전체가 일치했다. 2.5초 대피로 얻은 보온 20이 5.5초 만료됐다. 온기 60 → 40, 속도 4 → 3.2, `cold(3.2)` 한 건이다. 독립 계산은 `4 × min(1, (60 − 2 × 10) × 0.02)`다. | [정적 설명](cli-explain.json)은 속도가 읽는 pace·warmth를 열거한다. 변경 기록은 전후 값과 규칙을 제공한다. 식 내부에서 실제로 읽은 모든 값을 기록하지 않는다. 캔버스 정의·배치·개인 세션 분리는 문서로 확인했고 GUI 왕복은 실행하지 않았다. |

저장·복제에서 같은 이름의 의미도 구분했다. `docs/guides/gameplay/persistence.ko.md:5,37,175`의 저장 슬롯 revision은 쓰기 충돌을 막는 번호이고 스냅샷 안의 revision은 ECS 구조 번호다. `docs/guides/gameplay/network.ko.md:127,195`의 일반 서버 스냅샷에는 수신증 이력이 없고 저장형 방은 별도로 보관한다. `composition-autosave.test.ts:75`와 `composition-network-actions.test.ts:46,113`은 각각 확정값 저장과 중복 요청·확정 후 실패의 처리를 검사한다. 외부 장치나 다른 서버에 대한 전달 보장은 이번 범위에 없다.

### 고정 사례와 한계

- **A** · `tests/semantic-kernel-music.test.ts`의 2,048 Hz PCM, 0.25초 표본과 입력 5쌍을 객체·JSON·YAML로 실행했다. 4 Hz 물리와 8 Hz 화면을 1초까지 비교한다. 0.25초의 타이머가 같은 시각 입력보다 먼저 실행되므로 진폭 0.5일 때 0.5초 중력 11, 주파수 128 Hz일 때 갱신 후 각도 0.25 rad다. 노출은 프레임 설정값이며 최종 픽셀은 미검증이다.
- **B** · `tests/semantic-kernel-worlds.test.ts`의 목재 3과 한 부지에서 범람·동일 리비전 경쟁·철거·자원 부족을 검사했다. 범람은 `site.flooded`, East 건설 뒤 West 요청은 `ecs.staleRevision`, 철거 뒤 재시도는 `site.shortage`다. 건설 시 목재는 0, 출력은 `built` 한 건이다. 폭 6의 배치 중심을 이용한 경로와 내비게이션을 대조했다. 후보 생성 및 제출은 호스트가 하며 같은 리비전의 두 요청을 순서대로 제출한다. 실제 병렬 스레드 경쟁은 미검증이다.
- **C** · 같은 파일에서 격자 중심의 기온 14, 일조 0.75, 강수 입력 0·1·2·8을 6일간 비교했다. 수분은 `rain × day / 2`, 성장은 `3 × rain × day × (day + 1) / 16`이다. 3 이상이 되는 첫 채집일은 순서대로 6일 내 없음·4일·3일·1일이다. 2일차 직후 저장본의 이후 상태와 행동이 일치했다.
- A와 C의 시드는 17, B는 `src/engine/composition/simulation.ts:340`의 기본값 0을 사용한다. 탐험자 검사의 시드는 0이다. 동일 런타임·호스트 구현·입력 순서와 정수 마이크로초 시계를 전제했다. 이 검사는 A~C의 고정 사례다. 독립 블라인드 실험 D, 네 가지 편집 왕복 인수, 타 런타임 결정론은 미검증이다.

## 성능 재현

```sh
for i in 1 2 3; do
  node tests/semantic-kernel-bench.mjs --regions > "../review/run-$i.json" || exit 1
done
node tests/semantic-kernel-compare.mjs --regions ../review/run-*.json > ../review/compare.json
```

각 실행에서 규모마다 새 V8 프로세스와 강제 GC를 사용했다. 시드 17, 워커 0, 추적 꺼짐이다. 서로 참조하지 않는 최대 2,000개 단위의 지역을 순차 처리했다. 10만 개 수치는 50개 게임의 합계다. 단일 게임 10만 개의 근거로 사용할 수 없다. 고정 입력은 초기 samples=0과 gust=2×samples다. 전체·일부 갱신은 reading을 보내고, 출력은 개체당 gust를 하나씩 생성하며, 구조 편집은 지역당 Station0에서 Station1로 neighbor 한 건을 연결한다. 프로파일링은 시간 측정과 분리했다.

- 전체 컴파일은 1회 예열 후 5회, 관계 편집은 2회 예열 후 5회다. 전체 갱신·일부 갱신·출력은 각각 2회 예열 후 20회다. 틱 묶음 크기는 각각 4·256·4, 구조 편집은 1이다. 개별 실행에서 중앙값과 p95는 오름차순의 ⌈p × n⌉번째 값이다. 아래 표는 각 통계의 세 실행 중앙값이다.
- 최대 RSS는 프로파일링을 포함한 규모별 V8 프로세스 전체의 값이다. 할당량은 4,096바이트 간격의 V8 표본 추정치다. 컴파일 할당량은 수집하지 않는다. 측정기는 모든 개체의 파생값과 출력 수, 연결 대상을 검사한다. 독립 외부 장치 입출력 비용은 포함하지 않는다.
- 증분 컴파일 시간·재사용 계획 수 및 워커 효율은 이 기준 경로에서 **미지원**이다. 측정치 0으로 대체하지 않았다. 워커 수 0은 실행 설정이다.
- 비교기는 기준 세 실행의 중앙값에 최대 절대 편차의 두 배, 지표별 최소 허용 폭, 할당 표본 오차 중 적용 가능한 가장 큰 폭을 더한다. 최소 허용 폭은 시간 중앙값·RSS·할당량의 10%, p95의 20%다. 처리량은 틱당 처리 항목 수와 중앙값으로 계산하며 별도 회귀 판정 수에 중복해 세지 않는다.

### 측정 결과

기존 기준선의 시간 중앙값 20개는 문서의 표시 정밀도에서 원자료와 모두 일치했다. 독립 측정 [1회](run-1.json)·[2회](run-2.json)·[3회](run-3.json)와 [실행 시각](bench.txt)을 보관했다. [공식 비교 결과](compare.json)를 `python3 -B ../review/recalculate.py`로 [별도 계산](recalculate.py)해 확인했다. 기존·재현 원자료의 표본 수, 중앙값, p95, 처리량과 비교기의 지표별 기준·상한·판정이 일치했다. [재계산 요약](summary.json)에는 배치별 처리량과 할당 추정치도 있다.

값은 세 프로세스의 중앙값 / p95를 각각 집계한 값이며 단위는 ms다. RSS는 KiB다.

| 개체 | 지역 | 전체 컴파일 | 전체 갱신 | 일부 갱신 | 출력 | 관계 편집 | 최대 RSS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1 | 3.038 / 3.358 | 0.030604 / 0.040677 | 0.000314 / 0.000438 | 0.014781 / 0.018500 | 3.168 / 4.291 | 121,136 |
| 1,000 | 1 | 27.791 / 30.528 | 0.128240 / 0.215386 | 0.000263 / 0.000276 | 0.081156 / 0.145479 | 26.620 / 31.111 | 317,712 |
| 10,000 | 5 | 235.874 / 244.956 | 4.017 / 4.176 | 0.001046 / 0.001645 | 1.655 / 1.989 | 219.001 / 222.891 | 1,535,168 |
| 100,000 | 50 | 2,302.812 / 2,328.968 | 81.322 / 99.114 | 0.020143 / 0.021619 | 39.183 / 40.089 | 2,731.269 / 3,415.513 | 4,428,096 |

**판정은 60개 지표 중 59개 허용 범위 안, 1개 초과**다. 측정 세 번 모두 정상 종료했고 시간 초과·메모리 부족·필수 표본 누락은 없었다. 첫 세 번의 원자료를 전부 사용했다.

| 규모 | 초과 지표 | 기준 | 허용 상한 | 재현 | 세 실행 값 |
| ---: | --- | ---: | ---: | ---: | --- |
| 1,000 | publish.medianMs | 0.072667 | 0.0799337 | 0.081156 | 0.081156 / 0.078771 / 0.087739 |

비교기는 종료 코드 1을 반환했다. 같은 구현을 다시 측정해도 위 지표가 상한을 넘었다. 원인이나 변경 후 구현의 영향은 이 실험만으로 판정할 수 없다. 기준선과 허용 폭을 그대로 유지했다. 명세의 재측정 절차를 적용할 때는 이 기록을 보존하고 별도 세 번 전체를 비교해야 한다. 이번 독립 재현에서는 첫 묶음을 그대로 보고한다.

기능 기준선과 여섯 영역의 차이표는 재현됐다. 실패 입력의 예상된 거부·확정 후 전달 실패, 지원하지 않는 측정 경로, 실행하지 않은 검증 항목은 각각 구분했다.
