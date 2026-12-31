# Virtualized GI v1 · 03 Ultra 통합 기록

[설계 계약](contract.ko.md) · [V0 원장](evidence/03/v0.json) · [실행 명령](evidence/03/run.ko.md) · [사용 예](../../../guides/rendering/hybrid-lighting.ko.md#가상화-gi의-순위와-복원-방식-바꾸기) · [04 재개](#resume)

**2026-12-31 · 현재 워크트리에서 P0~P5를 연결했다.** 같은 장면에서 A(직접광), B(기존 하이브리드), V(표면 기반 GI)를 바꿀 수 있다. 최초 통합본을 V0로 고정한다. WebGPU 두 장면에서 조명 셀이 실제로 기여할 수 있는 표면을 확인했다. 정지 진단의 지지율은 목표보다 낮고 WebGL 2 두 장면은 이 구간에 게시가 없었다. 성능·품질 합격은 보류한다.

```ts
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'

const surface = lighting.virtualized()
const byArea = render.define(
  'survey.area',
  surface,
  render.override(lighting.refresh({ priority: 'sum' })),
)
const withoutHistory = render.define('survey.once', byArea, render.remove('lighting.history', 'feature'))
const restored = render.define('survey.reuse', withoutHistory, lighting.history())
```

[기본 정책](../../../../packages/rendering/src/lighting/policy.ts)은 `progressive()`에 수신면과 이력을 합성하고 배치·순위·복원을 교체한다. [역할 정의와 검증](../../../../packages/rendering/src/lighting/roles.ts)은 기존 버전의 단위와 매개변수를 보존한다. 장치, 카메라, 시계와 임대는 선언에 넣지 않는다. 예제 [두 호스트의 공통 세션](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts)이 읽기와 수명을 소유한다. 장면별 엔진 분기, 수동 프로브, 사전 조명 파일, 예열, 축소·복원과 생성 프레임을 추가하지 않았다.

## 1. 구현 및 반례

[제품 시험 디렉터리](../../../../packages/rendering/tests/virtualized-gi/)의 파일명으로 구분한다. 기록 장치의 회신과 타이머는 합성 입력이다. 해당 시험은 래스터 성능의 근거로 쓰지 않는다.

| 단계 | 연결한 동작 | 정상·거부·회귀 확인 |
| --- | --- | --- |
| P0 | [표현 페이지](../../../../packages/rendering/src/lighting/receiver-page.ts)에서 `observation.pin`, `representation.compile/open`과 표시 그룹을 연결한다. GI는 같은 판에 별도 `query`를 쓴다. 슬롯 표와 기하 대응·피복·광선 투과 요구를 분리한다. [수신면 패스](../../../../packages/rendering/src/lighting/receiver-passes.ts)는 주 깊이와 일치한 인스턴스·기하 법선을 기록한다. | `p0`, `p0-receivers` 통과. 원본 면 0, 슬롯 재사용, 판·권한·단위·순서 오류, 불연속 깊이와 법선, 마스크 중복, 화면 끝과 넘침 재개, 직렬화·역할 제거와 복원 확인. 기존 B에서 반사 개수 입력을 따로 묶던 진단이 거부됐다. 기존 입력 연결을 허용하고 V의 쓰기 검사는 유지했다. |
| P1 | [순위 함수](../../../../packages/rendering/src/lighting/receivers-rank.ts)가 한 묶음의 전 후보를 보고 증명되지 않은 면을 제외한다. 같은 지분은 한 번만 계산한다. 처리 중 작업은 지키고 16칸을 모두 채워도 다음 묶음이 경쟁할 수 있다. | `p1` 및 [독립 계산](fixtures/02/surface.mjs) 통과. 순서·합·미피복 우선의 합성 입력은 각각 74·103·104픽셀이다. 이미 확보한 지분, 뒤늦은 기하 거부, 두 눈의 동일 작업, 남은 비용·기한과 다음 묶음 진입을 검사했다. 전체 화면의 모든 타일을 동시에 정렬한 수치는 아니다. |
| P2 | [원본 기하 검사](../../../../packages/rendering/src/lighting/receivers-geometry.ts)와 [배치 함수](../../../../packages/rendering/src/lighting/receivers.ts)는 논리 주소와 열린 쪽 캡처 위치를 분리한다. 실제 양면 거리와 연결된 면을 사용한다. | `p2` 계열 통과. 얇은 차폐·반전·다른 성분·원점 변경을 거부하고 이동, 면 재분할, 격자 대조, 모서리별 부모 마스크를 확인했다. 네이티브 카메라에서 CPU 중심 광선 96개씩을 검사했다. 거대 구조물 적중 94·확인 85, 검은 사막 41·37에서 각각 16셀을 선택했다. |
| P3 | [표면 복원](../../../../packages/rendering/src/lighting/surface-shader.ts)은 네 모서리 지분을 먼저 고정하고 유효한 가장 세밀한 행을 지분마다 한 번 사용한다. `probe.irradiance`와 진단이 같은 코드를 쓴다. | `p3`, [광량 검산](fixtures/02/energy.mjs) 통과. 미확인·부분·암실·하늘, 부모와 자식, 동등한 외부 작성자 재합성, 잘못된 의존·방정식·단위·진단을 구분한다. 기존 단독 조도 투영까지 완전한 생산자를 요구하던 회귀를 수정했다. |
| P4 | [호스트](../../../../packages/rendering/src/lighting/host.ts)는 여섯 면과 투영·거리·SH, 켜진 반사 필터의 실제 실행 및 장치 완료를 확인하고 비활성 뱅크를 게시한다. [편집 판정](../../../../packages/rendering/src/lighting/cache-edits.ts)은 국소 영향이 닿지 않음을 입증한 완료 행만 보존한다. | `p4` 계열과 [수명 검산](fixtures/02/lifetime.mjs) 통과. 광원 순서, 이동 발광, 범위 미상, 원복, 취소·늦은 완료, 장치 손실, 슬롯 교체와 두 뷰를 시험했다. 기하 변경의 범위를 모르면 보수적으로 모두 무효화한다. |
| P5 | [뷰별 수집](../../../../packages/rendering/src/lighting/receiver-read.ts), 공유 셀과 `createBufferResidency/published`를 기존 제출 경로에 연결했다. 주 화면 이후 남은 예산을 쓴다. 지원되는 타이머가 없으면 완료 기반 비용으로 한 단계씩 허용한다. | `p4`의 임대·재시도, `p5`와 [공동 임대](fixtures/02/residency.mts) 통과. 두 임대 한 전송, GI만 취소, 마지막 제출 후 회수, 압박·복구, 다른 월드와 선언 변경을 검사했다. 이전 표가 닫힌 채 재사용되던 문제와 월드 전환 누수를 수정했다. 조작·진단·실제 표시를 구분한다. |

**구현 범위.** 두 API 모두 공통 래스터 패스와 비동기 읽기를 사용한다. 한 번에 16×16픽셀 타일 최대 256개, 타일당 4그룹, 64 KiB를 읽는다. 넘친 픽셀은 재방문 때 이어서 처리한다. 이전 카메라에서 늦게 온 요청은 동일 기하 판에서 작업을 이어가는 데만 쓰며, 표시 시 현재 픽셀의 슬롯·위치·면 방향을 다시 검사한다. 기하 원본과 5 mm 안에서 대응할 수 없는 면, 알파 절단이나 GPU 전용 기하처럼 대응을 증명하지 못한 경우는 미확인으로 남긴다. 표시 슬롯의 표현 페이지를 공유하며 모든 메시를 새 형식으로 변환하지 않는다. CPU의 기하 색인과 뷰 자원은 보수적 크기로 예산을 청구한다. 물리 메모리 최고치에 대한 실측은 남아 있다.

## 2. 재현 명령과 결과

저장소 루트, Node.js 22.16.0. 시작 시 `main`의 `b20102cd`에서 다른 작업의 병합을 거쳐 V0 수집 시 `76b5e802`였다. 워크트리 변경을 포함한다. 판정에는 [실행본 지문](evidence/03/v0.json)과 [진단 번들·공개 색인](evidence/03/build.json)을 사용한다. 01과 02의 과거 지문은 보존했다.

```sh
p=docs/features/virtualized-gi/v1
d="$p/fixtures/02"
e="$p/evidence/01"
v="$p/evidence/03"
b=docs/features/rendering/precomputed-lighting
x=examples/rendering/spatial-scan
out=$(mktemp -d)
EVERLIGHT_GI_SCENE_PROBES=1 node --import tsx --test --test-concurrency=1 packages/rendering/tests/virtualized-gi/p*.test.ts
node --import tsx --test --test-concurrency=1 "$d"/{surface,energy,lifetime,metrics,sources}.mjs "$d/residency.mts" "$v/collect.test.mjs"
node --import tsx "$d/frames.mts"
node --import tsx --test --test-concurrency=2 packages/rendering/tests/representation-*.test.ts packages/rendering/tests/hybrid-lighting/h*.test.ts "$x/trace-policy.test.ts"
node --import tsx --test --test-concurrency=1 packages/rendering/tests/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts "$x"/{aerial,trace-policy,offline,trace-shutter,scans}.test.ts tests/composition-units.test.ts
node --import tsx "$b/evidence/04/guide.mjs"
for folder in packages/rendering "$x" packages/editor "$d"; do node_modules/.bin/tsc --noEmit -p "$folder/tsconfig.json"; done
node --import tsx packages/capability/src/main.ts
node --import tsx scripts/check-public-api.mjs
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#virtualized'
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/representation#published'
node --import tsx "$d/build.mjs" dist/core/api.json --report
node --import tsx "$e/observations.mjs" artifacts/hybrid-lighting/04 | diff -u "$e/observations.json" -
node --import tsx "$e/receiver.mjs" "$out/receiver" webgpu,webgl2 tower,basin receiver
node --import tsx "$e/receiver.mjs" "$out/split-wgpu" webgpu tower,basin split
node --import tsx "$e/receiver.mjs" "$out/split-gl" webgl2 basin,tower split
```

- 제품 시험 44/44, 독립 검산과 수집기 26/26, 기존 표현·하이브리드 143/143, 기본 렌더러·추적·예제 회귀 118/118 통과. 명령 사이 중복이 있어 단순 합산하지 않는다.
- `frames.mts`에서 A01·A·B의 입력과 실제 V의 편집·원복, R 두 시드 계획을 다섯 관측에서 확인했다. 02의 빈 역할로 대체하는 선언은 거부해야 한다. 기존 R 자료의 두 시드 1306·1879 각각 256 SPP와 저장된 관측 원장을 대조했다. 새 기준 영상 생성은 수행하지 않았다.
- 네 타입 검사, 두 Vite 빌드, 186개 공개 진입점 검사, CLI 두 함수 조회, 가이드의 두 기록 프로필 A → B → V → A 통과. V의 이름과 타입을 색인에서 찾을 수 있다. 초기 편집기 빌드의 다른 예제 의존성 누락은 해당 작업이 반영된 뒤 원본 설정으로 다시 확인했다.
- `node --import tsx skills/everlight/scripts/grove.mjs`로 네 표현 질의를 실행했다. `node --import tsx --test --test-concurrency=2 tests/everlight-skill-representation.test.mjs examples/rendering/copperbend/*.test.ts` 22/22, `node --import tsx --test tests/docs.test.ts` 3/3 통과. [02 재현 명령](contract.ko.md#replay)의 기존 H0 관측 14,400개·H1 단위·광량·수명·판정기와 `reference.mjs --observation tower` 계획, 01 저장 자료 검사와 표현·격자 재계산도 확인했다.
- 01의 `composition.mjs`는 같은 내용의 공급자라도 이름이 달라지면 거부하던 과거 반례를 기대해 현재 구현에서 실패한다. `node --import tsx "$e/composition.mjs" --v0`로 [동등한 공급자가 두 프로필 모두 진단까지 도달하는 결과](evidence/03/composition.json)를 확인한다. 기존 판정과 원본 JSON은 그대로 보존했다.

## 3. 실기에서 측정한 결과

Apple M1 Max, Chrome 159.0.8154.113, ANGLE Metal. GPU 작업은 장치 잠금 아래 하나씩 90초 이내로 실행했다. 전원 상태는 미확인이다. [정지·동작·조작 원장](evidence/03/v0.json)의 V0 제품 지문과 [01의 진단을 다시 빌드한 지문](evidence/03/build.json)을 구분한다. 진단은 7.68초의 정지 입력이며 각 실행의 시작부터 준비 시간을 별도 기록한다.

### V0 · 네이티브 정지 진단

| API | 장면 | 크기 | 게시 / 연결 행 | 유효 표면 | 지지율 > 0 | 지지율 ≥ 0.8 | 0.8 이상 비율 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| WebGPU | 거대 구조물 | 1080×1920 | 1 / 1 | 2,043,465 | 6,346 | 3,172 | 0.1552% |
| WebGPU | 검은 사막 | 1920×1080 | 3 / 3 | 879,975 | 1,931 | 222 | 0.0252% |
| WebGL 2 | 거대 구조물 | 1080×1920 | 0 / 0 | 2,043,465 | 0 | 0 | 0% |
| WebGL 2 | 검은 사막 | 1920×1080 | 0 / 0 | 879,975 | 0 | 0 | 0% |

- 네 실행의 독립 직접광과 발광·간접광 합계 검사는 각각 6,220,800채널 중 허용 오차 초과 0개다. WebGPU에서는 양수 지지율 픽셀 모두 간접광 RGB 중 한 채널 이상이 양수였다. 반사나 기존 표면광도 간접광에 포함되므로 V만 켰을 때의 차이와 동일시하지 않는다.
- 네 실행의 최종 수요는 각각 16개였다. WebGL 2는 두 장면 모두 최종 승인 사유가 `foreground`였다. GPU 타이머가 없어 완료 시각으로 계산한 주 화면 예산 입력이 각각 31.26 ms와 24.14 ms였다. 갱신 한도는 `max(0, min(2, 14 − mainMs))`이다. 이 진단은 여러 레이어를 캡처하므로 표시 FPS를 유추하지 않는다.
- 읽기는 정지 측정 구간 2초를 지난 최초 캡처다. 분모는 진단용 표면 마스크이며 독립 기준 광선과의 일치 여부는 미판정이다. 이 표로 2초 이내 수렴, 이후 유지 또는 V로 인한 오차 감소를 증명하지 않는다.

### V0 · 제품 조작과 이동

| 호스트 | API | 관측 | 결과 |
| --- | --- | --- | --- |
| 독립 실행본 | WebGPU | tower-fhd · gain | 조작 10단계 통과 |
| 독립 실행본 | WebGL 2 | basin-fhd · sunSide | 조작 10단계 통과 |
| 에디터 | WebGPU | detail · seam | 1400×1960 조작 10단계와 한 픽셀의 진단값 통과 |
| 에디터 | WebGL 2 | tower-fhd · gain | 조작 10단계 통과 |

열기 → 이동 → 편집 → 원복 → A → B → V → 닫기 → 재열기 → 라이브 복귀를 실행했다. 캔버스·활성 크기·PNG·입력과 선택을 대조했다. 네 조합은 대표 관측이며 모든 편집의 전체 교차표, 실제 모니터 표시, 20회 반복과 실기 장치 손실은 미실행이다. 두 뷰 공유, 취소·처리 중 압박과 손실은 기록 장치에서 확인했다.

거대 구조물 WebGPU 독립 실행본의 `--frames 520`은 네 구간 총 2,080회 제출이다. 첫 제출은 A, 249번째 V 계획, 251번째 실제 선택, 253번째 수요·허용, 255번째 첫 게시와 연결이다. 선택된 제출 1,830회 중 완료 행이 화면에 연결된 제출은 510회였다. 이 수는 지지율이 양수인 픽셀 수와 의미가 다르다. `unselected-startup`이므로 첫 행부터 전부 V였다는 기준은 충족하지 않는다. 초기 20·80·260프레임 시험은 준비 구간에서 실제 선택을 확인하지 못해 `policy.fallback`으로 거부됐다. 280프레임 시도는 GPU 잠금 대기 한도에 걸려 미실행으로 남겼다. 이동마다 미완료 캡처를 취소하던 문제도 수정했다. 520프레임은 연결 검사이며 정식 720프레임 3회 비교에서 제외한다.

### 기존 B 진단 재측정

[원본 두 구도 240회](evidence/03/receiver/)에서 WebGPU 거대 구조물 3행, 검은 사막 6행, WebGL 2 거대 구조물 0행, 검은 사막 9행을 기록했다. [반사와 확산을 분리](evidence/03/split/)하면 WebGPU에서 지지율이 0이어도 반사 때문에 달라지는 픽셀이 각각 16,510개와 36,361개였다. 이 차이는 확산광 수렴으로 세지 않는다. WebGL 2 검은 사막도 36,361개였다.

**실패.** WebGL 2 거대 구조물 B의 분리 시험은 400회 안에 필요한 1행을 만들지 못했다. `Unreached row count 0`으로 종료했고 독립 실행으로 다시 확인해도 같았다. 행을 강제로 채우거나 01의 이전 결과로 대체하지 않았다. 이 조합의 반사·확산 분리 수치는 미판정이다.

<a id="resume"></a>
## 4. 04 Persistent 인계

1. [소스 묶음별 지문](evidence/03/source.json)과 [V0 원장](evidence/03/v0.json)을 확인한다. 로컬 원본은 `artifacts/virtualized-gi/03/20261231-v0/`의 `standalone`, `editor`, `runs`, `logs`에 있다. 빌드·선형 버퍼·PNG·원시 시간 기록은 Git 제외 대상이다. [재계산 명령](evidence/03/run.ko.md#receipt)으로 검산한다. 다른 장치에서는 새 결과 디렉터리를 사용한다.
2. [동일 조건 비교](evidence/03/run.ko.md)로 두 API에서 다섯 관측의 A·B·V0를 수집한다. 누락된 WebGL 2 거대 구조물 분리 시험과 정지 시 무게시부터 조사한다. 진단 읽기의 비용과 실제 제출을 분리하고 강제 예열 없이 가림·편집·원복을 먼저 대조한다.
3. 기준 R의 독립 표면 마스크, 셀 제외 차분, 16셀 대조군의 실제 도달 범위, 수렴 유지, 간접광 오차, 물리 메모리와 실제 표시 시간을 확인한다. 90% 도달, 오차 20% 개선, 60 fps, 주 화면 12 ms·갱신 2 ms·추가 128 MiB 달성을 주장하지 않는다.
4. [04 한도](development.ko.md#measure)는 0/6에서 시작한다. 목표 충족 또는 기각·중단·원복을 포함해 변경안 여섯 개에서 중지한다. 05는 채택한 판의 원본으로 독립 검증한다.

## 04 Persistent · 측정과 개선

[측정 결과와 변경 원장](measurements.ko.md) · [재현 명령](evidence/04/run.ko.md) · [정상·거부·회귀 시험](evidence/04/tests/)

**2027-01-01 KST · 사용자 요청으로 측정 종료, 누적 6/6.** 위의 0/6은 03을 종료했던 시점이다. C1의 기각을 포함해 한도를 소진했다. C6를 중단 시점의 소스로 보존했다. A01 30세션과 V0 실행본 54세션을 검산했고 C6의 전체 품질·성능 판정은 미완료다. [05 인계](evidence/04/05-handoff.ko.md)에 남은 증거를 적었다. 동일한 v1에서 일곱 번째 변경안을 시작하지 않는다.

- [V0](evidence/03/v0.json) 실행본을 보존했고 C1~C6의 [변경 전후 소스 지문과 패치](evidence/04/changes/)를 별도로 저장했다. [계측기](evidence/04/measurement.test.mjs)는 중복 제출, 지연된 타이머의 재사용, 분모 축소, R 시드와 시각 불일치 및 후면 신호를 거부하는지 시험한다.
- `bash docs/features/virtualized-gi/v1/evidence/04/check.sh C6`에서 65 + 36 + 143 + 118개 및 렌더링 타입 검사를 통과했다. `interfaces.sh C6`에서 V0 원본 일치, 14,400개 재생 입력, 두 프로필 가이드, 예제·에디터·픽스처 타입, 공개 API 206개 진입점, CLI, 02 빌드와 표현 회귀를 확인했다. [첫 문서 검사](evidence/04/tests/C6-interfaces/docs.log)에서 이 페이지로부터의 04 연결 누락과 별도 기능 문서의 링크 오류가 발견됐다. 이 페이지에 04 링크를 추가했다.
- 제품 동작, 조명 정확성과 품질, 실제 표시 속도와 메모리의 판정을 분리한다. 완료·미완료·미판정의 근거는 [측정 원장](measurements.ko.md)에 남긴다.
- 마감 시점에 다른 작업의 호스트 깊이 출력과 빈 그리기 변경을 제외한 Git 인덱스에서 [GI 시험 65개](evidence/04/tests/C6-isolated.tap)를 모두 통과했다. 첫 분리 타입 검사에서 제외했던 애니메이션과 절차적 모델링·재질 시험의 입력 파일을 같은 인덱스에서 추가한 뒤 렌더링 타입 검사도 통과했다. [계측기 시험 13개](evidence/04/tests/C6-repeated.tap)와 [현재 작업본 문서 검사 3개](evidence/04/tests/C6-doc-final.tap)가 모두 통과했다. 실기 확인이 필요한 항목은 이 결과로 판정하지 않았다.
