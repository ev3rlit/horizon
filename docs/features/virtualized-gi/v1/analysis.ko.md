# Virtualized GI v1 · 01 Ultra 전체 시스템 분석

[제안서](proposal.ko.md) · [기존 검증 기준](verification.ko.md#quality) · [P0~P5 인계](#handoff) · [재현 명령](#replay) · [02 통합 설계와 변경된 소스 판](contract.ko.md#replay)

**2026-12-31 · 분석 완료.** 거대 구조물의 간접광에는 두 가지 제약이 있다. 주 화면이 시간 예산을 다 쓰면 캡처가 지연된다. 캡처가 끝나도 지금 방식으로 고른 16셀은 화면에 보이는 표면 대부분에 닿지 않는다. 가림을 모두 통과시킨 CPU 계산에서 거대 구조물의 2,433,109픽셀 중 2,267,054픽셀이 기본 16셀의 보간 범위 밖이었다. 검은 사막에서는 셀을 추가하자 기존에 신뢰도가 높던 표면의 값이 급락했다.

**통합의 첫 과제는 같은 판의 표면을 끝까지 식별하는 것이다.** 표현 모듈로 어떤 면을 읽을 수 있는지 결정하고, 기존 조명 선언으로 그 면에 쓸 빛을 계산할 수 있다. 두 시스템을 잇는 데 필요한 결정은 표면별 요청의 순서, 가림을 통과한 위치, 계층별로 나눠 맡을 면적, 읽는 동안의 자원 보존이다. 각각을 독립적으로 바꿔야 효과를 구분할 수 있다.

| 이번에 확인한 것 | 판정 |
| --- | --- |
| 현행 기능 | 조명 67건, 표현 76건이 각 작업본에서 통과했다. 공개 합성, 관측 및 편집, 늦은 완료와 두 뷰를 추가 검산했다. |
| 기존 하이브리드 B의 실기 | 두 API에서 원본 두 구도와 얇은 벽을 새로 측정했다. 앞면 확산광의 가중치와 전체 간접광 변화가 달랐다. |
| 새 정책 V | 두 시스템이 한 빌드에 없고 V를 실행·판정하는 경로도 없다. V의 화질 개선, 2초 수렴, 조작 지연, 실제 표시 속도, 비용은 미판정이다. |

<a id="scope"></a>
## 1. 두 작업본의 경계

[출처와 변경 지문](evidence/01/scope.json)은 커밋, 미커밋 파일, 소스 묶음별 SHA-256, 패키지 내보내기, 타입 경로, 로컬 CLI 색인을 담는다. Node.js 22.16.0으로 각 루트에서 조회했다. 표의 함수는 이번 분석에 쓰인 일부다.

| 확인한 항목 | 주 작업본 `37c2b995` | 별도 표현 작업본 `3d8fe0cf` + 작업 중인 소스 |
| --- | --- | --- |
| `everlight-engine/observation` | `observation.pin` 사용 가능. `match` 미등록 | `observation.pin`, `observation.match` 사용 가능 |
| `@everlight/rendering/lighting` | 소스·타입 경로·내보내기·색인에 `lighting.progressive`, `lighting.projector`, `lighting.readConfidence` 확인 | 전용 모듈 없음. 함수 상세 조회 `api.missing` |
| `@everlight/rendering/representation` | 전용 모듈 없음. 모듈 조회 `api.module` | `representation.compile`, `plan`, `open`, `stream`, `augment`, `replace` 확인 |
| `dist/core/api.json` | 스키마 3. 최초 조회 `da969f27…`, 재조회 `6029f75e…` | 스키마 3. `b29daae7…` |

분석 중 주 작업본의 색인이 바뀌어 공개 경로를 다시 조회했다. 위 세 모듈의 지원 경계는 같았다. [지문 계산](evidence/01/scope.mjs)은 지정한 경로의 파일명과 파일 해시를 정렬해 계산한다. 디렉터리 지문은 조사 시점의 소스이며 실기별로 실제 실행한 번들 지문은 각 JSON에 따로 있다.

**같은 빌드에 필요한 작업**

1. 두 루트의 공통 조상은 `3d8fe0cf`다. 비교 범위에서 양쪽이 변경한 경로는 루트 `package.json`·`tsconfig.json`, `packages/rendering/package.json`, `packages/rendering/src/host/{index,types,view}.ts`다. 같은 파일을 바꿨다는 사실만 확인했으며 병합 충돌 여부는 미검사다.
2. 표현 쪽의 `observation/match.ts`와 공개 진입점, `rendering/src/engine.ts` 연결, 표현 공급자·세션·상주 코드, `far` 및 호스트 변경을 함께 대조해야 한다. 주 작업본에서 작업 중인 [호스트](../../../../packages/rendering/src/host/index.ts)의 `depth.ts`는 제출·장치 세대와 픽셀 깊이를 묶는다. 이전 제출의 임대가 활성 상태여도 새 픽셀 읽기는 현재 제출에 한정된다. 안정적인 면 ID·법선·피복과 뷰 교체·크기 변경 시 두 임대가 만료되는 경계를 맞춰야 한다.
3. [패키지 내보내기](../../../../packages/rendering/package.json), [타입 경로](../../../../tsconfig.json), [예제의 정확한 이름별 별칭](../../../../examples/rendering/viewer/vite.config.ts), Studio 번들, 배포 타입과 CLI 색인을 한 루트에서 대조한다. 표현 작업본의 `tsconfig`를 지정한 아래 실험은 일시적인 출처 선택이다. 통합 시 단일 모듈 인스턴스와 단일 호스트로 두 시험 묶음을 다시 실행한다.

<a id="observations"></a>
## 2. 하나의 촬영 입력이 화면에 도달하는 경로

[촬영 입력](../../../../examples/rendering/spatial-scan/hybrid-observations.ts)에서 만든 `FixedFrame`을 [투영기](../../../../packages/rendering/src/lighting/project.ts)에 넘긴다. 투영기는 토폴로지와 변위에 쓰는 입력, 곡률 제한이 있으면 카메라·크기·세분화 뷰까지 비교한다. 이 키가 바뀌면 기하를 다시 자른다. 정책 또는 재질이 바뀌면 문서를 합성하고, 월드 입력이나 광원만 바뀌면 기존 기하를 재사용할 수 있다.

[관측 검산](evidence/01/observations.mjs)에서 다섯 관측 모두 `A.cold → B.cold → B.revisit → B.edit → B.undo → A.undo` 순으로 투영했다. 월드 판은 `1·1·1·2·3·3`, 투영기가 센 문서 구성 횟수는 누적 `1·2·2·2·2·3`, 기하 생성은 각 1회였다. [결과](evidence/01/observations.json)의 수치는 CPU 투영 통계다. 장치의 재업로드 수와 실제 첫 조작 시각은 별도 계측이 필요하다.

| 관측과 크기 | 편집과 원복 | 키와 광원에서 확인한 변화 |
| --- | --- | --- |
| `tower-fhd` 1080×1920, `tower` 1280×1920 | `gain` 1 → 0 → 1 | `sourceKey` 유지, `viewKey` 변경. `scan.*` 8개의 광도가 0이 된다. |
| `basin-fhd` 1920×1080, `basin` 2582×1080 | `sunSide` 1 → −1 → 1 | 두 키가 바뀌고 태양 방향의 x 성분이 반전된다. |
| `detail` 1400×1960 | `seam` 6500 → 0 → 6500 | 두 키가 바뀌고 `seam.*` 8개의 광도와 재질 입력이 0이 된다. |

- **A01**은 `offline.output(frame, offline.realtime())`으로 보존했다. 대기와 방향광을 쓰고 A의 캐스케이드 그림자가 없다. [래스터 입력](../../../../examples/rendering/spatial-scan/offline.ts)의 A·B는 같은 월드에서 직접 조명 선언, 하늘 그라데이션, 직접 그림자, 재질·카메라·메시를 공유한다. 광원은 거대 구조물에 9개, 사막에 17개다. R의 발광체를 근사하는 점광원이 있어 같은 프레임 키만으로 광량 일치를 보장할 수 없다.
- **B**는 [공통 호스트](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts)의 `surveyLighting`에서 `lighting.progressive`에 `lighting.horizon`과 `lighting.horizonExposure`를 더하고 `prepare`에서 `aerial()`을 더한다. 노출·색보정이 같아도 화면 효과와 표면 반환광이 섞인다. 셀 차이는 같은 B 안에서 비교하고 A 대비 개선은 화면 효과를 분리해 측정해야 한다.
- **첫 표시**는 일반 경로에서 직접광을 먼저 제출하고 새 프로그램을 준비하는 동안 카메라와 월드 변경을 기존 뷰에 적용한다. 실패 시 직접 경로와 미지원 사유가 남는다. `?layers=1`은 첫 제출부터 B를 사용한다. 이 진단 경로로 첫 조작이 가능해지는 시간을 판정할 수 없다.
- **R**은 시드 1306·1879 각각 256 SPP다. [정지 기록](../../rendering/precomputed-lighting/evidence/04/b0/films.json)은 5관측 × 초기 상태 × 2시드, **6,214,328,320경로**다. 기존 필름의 게시 키와 픽셀별 256회 계수까지 대조했다. [이동 기록](../../rendering/precomputed-lighting/evidence/04/b0/moving-films.json)은 각 관측의 초기·편집 양쪽에서 `i=0,1,2,119,359,719`, 총 120건 **74,571,939,840경로**다. `[0,256)` 영수증·계수 해시와 저장된 휘도·마스크를 대조했다. 이동 원본의 모든 채널을 재판독하지 않았다. 편집 정지와 나머지 이동 시각은 이 자료로 검증할 수 없다. 이번 분석에서 R을 새로 렌더링하지 않았다.

<a id="representation"></a>
## 3. 표현 선택과 수명에서 발견한 반례

[표현 실험](evidence/01/representation.mjs)과 [결과](evidence/01/representation.json)는 별도 작업본에서 공개 API로 실행한 호스트 질의다. 실제 두 장면의 셰이더에는 이 경로가 아직 연결돼 있지 않다.

1. `observation.authorize`와 `observation.pin`으로 판 1의 메시, 밀도, 광선을 고정했다. `representation.compile`으로 선언을 직렬화 왕복해 같은 해시를 얻었다. `observation.match`에서 면 ID와 교차가 필요한 요청은 메시만, 투과율 요청은 복셀만 통과했다. 광선의 교차 거리는 2 m, 면 번호는 0, 밀도 ln 2인 1 m 구간 둘의 투과율은 약 0.25였다. 면 번호 0의 유효성은 그 입력에 한정된다.
2. `representation.replace`는 원본 면이 겹치는 분할을, `representation.augment`는 중복 쓰기를 거부했다. `program.affected(['stone'])`는 `brick → wall`만 지목했다. 어느 표현이 바뀌는지는 찾을 수 있다. 그 표현이 드리우는 그림자의 영향 범위는 별도로 구해야 한다.
3. 좌우 뷰가 `stone` 한 페이지를 공유했다. `mist`가 빠진 통합 요청은 `waiting`이고 이전 선택은 유효했다. 같은 스트림에 GI만 다시 요청하자 이전 선택은 `render.staleInput`이 됐다. `prepare`로 표시를 준비한 뒤 별도 질의를 보낸 경우에도 제출 전에 표시 선택을 읽을 수 없었다. 원본 읽기 권한은 이때 살아 있었다.
4. 표현 쪽 `stream.ts`의 `keep`은 최신 결정의 `current`와 `desired`에 포함된 페이지만 유지한다. 이전 결정의 `load`는 `render.notReady`로 거부됐다. 별도 스트림에서 판을 교체한 후 도착한 자료는 `render.farOwnership`으로 거부됐고 게시 대기 0건, 반대쪽 선택은 유효했다. 권한 자체를 철회하면 기존 값 읽기도 거부됐다.

표현 작업본의 `packages/rendering/tests/representation-contract.test.ts`에서 R2 시험은 속성 손실, 지연, 조건 불일치, 오차 미상, 추정치, 허용 한도 초과, 잘못된 범위를 각각 구별했다. 오차 구간이 판정 경계에 걸친 경우 `observation.atLeast`는 `null`을 반환한다. 이 상태로 표면 일치를 확정할 수 없다.

**02에 넘길 조건.** 미도착 요청을 표시와 한 묶음으로 기다리면 화면이 지연될 수 있고, 같은 스트림을 별도 요청으로 덮으면 앞선 선택을 잃을 수 있다. 표시 제출이 끝날 때까지 필요한 페이지를 유지하면서 선택적 GI만 보류하는 경우를 시험해야 한다. 소비자별 임대와 결정 묶음 중 무엇을 쓰든 메모리와 로드 비용은 공유한 만큼 한 번만 청구한다. `desired`와 `needs`는 준비에만 사용한다.

<a id="path"></a>
## 4. 요청한 셀이 화면에 쓰이기까지

### 4.1 같은 조명 정책을 펼치고 다시 합성하기

[실행한 합성 실험](evidence/01/composition.mjs)은 다음 선언을 `lighting.progressive()`와 직렬화해 비교한다. 슬롯에 쓸 모듈과 자원·패스 의존성은 기존 역할이 소유한다.

```ts
const b = lighting.progressive()
const expanded = render.define(
  b.id,
  lighting.direct(),
  render.compose(
    lighting.volume(), lighting.capture(), lighting.visibility(),
    lighting.irradiance(), lighting.reflection(), lighting.refresh(),
  ),
)
const changed = render.define(
  'analysis.distance', expanded,
  render.override(lighting.visibility({ mode: 'distance' })),
)
const off = render.define('analysis.off', changed, render.remove('lighting.visibility', 'feature'))
const restored = render.define('analysis.restored', off, lighting.visibility())
```

[기록 장치 결과](evidence/01/composition.json)에서 원본 보존·왕복·역할 교체·제거·복원, 충돌과 불완전한 캡처의 거부를 확인했다. `compute`가 있는 경우와 없는 경우 모두 복원한 모듈의 ID·코드·슬롯이 기준과 같았다. 제거 시 `lighting.support` 공급자가 사라지는 것까지 확인했다. 실제 흑색 출력 여부는 별도 시험이 필요하다.

한계도 재현했다. `render.extend`로 `probe.irradiance`에 똑같은 코드와 의존성을 둔 채 작성자 ID만 `analysis.diffuse`로 바꿨다. 두 프로필에서 컴파일됐지만 [검사기](../../../../packages/rendering/src/lighting/layers.ts)의 `measured`가 `lighting.diffuse` 이름을 요구해 읽기 전에 거부했다. **새 복원 정책이 컴파일돼도 기존 검사기가 그 의미를 증명하지 못한다.** 02에서는 기존 역할 안의 매개변수로 충분한지 먼저 확인한다. 외부 공급자까지 허용한다면 검사 경로가 동일한 분해식과 게시 행을 사용한다는 증명이 필요하다. 증명이 없을 때의 거부는 유지한다.

### 4.2 한 셀의 진행과 중단점

| 순서 | 현재 수행하는 일 | 값이 사라지는 이유 |
| --- | --- | --- |
| ① 후보 | [`demand`](../../../../packages/rendering/src/lighting/cache-demand.ts)가 화면 중앙부터 5×5 광선으로 축 정렬 상자와 만난 앞쪽 깊이를 추정한다. 2·4·8 m 계층의 이웃을 번갈아 넣고 고유 주소 16개에서 멈춘다. | 가늘거나 회전한 다리의 빈 곳도 상자에 맞을 수 있다. 실제 앞면·피복과 나중에 드러난 벽의 면적을 모르며, 잘려 나간 후보는 작업 큐에서 복구할 수 없다. |
| ② 요청과 읽기 | [`lighting.host`](../../../../packages/rendering/src/lighting/host.ts)가 뷰별 요청을 월드 풀에 모은다. `commit` 후 현재 요청 중 조회 가능한 행을 간격 순으로 정렬한다. | 하나라도 연결된 제출은 `lighting.cells > 0`이다. 연결된 행이 실제 픽셀에 닿는지는 이 지표로 알 수 없다. |
| ③ 허용 | [예산 판정](../../../../packages/rendering/src/lighting/cache-budget.ts)은 기본 설정에서 `max(0, min(2, 14 − 주 화면 비용))` ms와 해당 작업의 추정 비용을 비교한다. 완료 표본이 없거나 미완료 제출이 두 건 이상이면 보류한다. | 주 화면이 한도를 쓰면 `foreground`, 여유가 있으나 예상 작업보다 작으면 `estimate`다. 타이머가 없으면 보수적인 완료 지연과 한 단계 제한을 쓴다. |
| ④ 생산과 게시 | 기본 B는 여섯 면, 투영 한 단계, 반사 필터 세 단계를 진행한다. [투영](../../../../packages/rendering/src/lighting/projection.ts)은 거리와 모멘트, SH 9계수를 계산한다. 쓰기 행은 `2 × slot + writeBank`다. [캐시](../../../../packages/rendering/src/lighting/cache.ts)는 제출 시 행을 고정하고 마지막 장치 완료 후 `complete`, 다음 유효 경계에서 `commit`한다. | 허용량이 1보다 커도 현재 한 뷰의 한 제출은 최대 한 단계만 실행한다. 16셀을 새로 완성하려면 최소 160회가 필요하다. 60 Hz의 2초는 120회다. 이는 전체 생산의 하한이며 90% 수렴에 꼭 16셀이 필요하다는 뜻은 아니다. |
| ⑤ 셰이딩 | [복원 함수](../../../../packages/rendering/src/lighting/projection.ts)가 앞뒤와 지지 반경을 검사하고 삼선형 가중치에 가시성을 곱한다. 양수인 가장 촘촘한 계층에서 `E = Σ(wᵢEᵢ)/Σwᵢ`, `c = min(1, Σwᵢ)`를 반환한다. | 범위 밖·뒷면·차폐는 0이다. 더 촘촘한 계층의 작은 가중치가 큰 간격의 기여를 전부 밀어낼 수 있다. 반사는 별도 상자와 거리 판정을 쓴다. |
| ⑥ 선형 검사 | [`lighting.readConfidence`와 `lighting.readLayers`](../../../../packages/rendering/src/lighting/layers.ts)는 앞면 확산의 `c`와 가장 강한 행, 선형 발광·직접광·간접광 I·전체광을 각각 읽는다. | I는 표면에서 돌아온 확산광, 얇은 표면의 뒤쪽, 반사와 지평선 반환광을 포함할 수 있다. 검사용 SH는 열린 하늘 광선을 제외한다. 직접광은 전체에서 발광과 제한된 I를 뺀 잔차여서 에너지 합만으로 각 항의 정확성을 확인할 수 없다. |

`afterSubmit`은 제출 이후의 수명과 완료를 처리한다. 이 이름만으로 주 화면이 독립적으로 먼저 표시됐거나 백그라운드 작업이 표시를 지연시키지 않았다고 판정하면 안 된다.

<a id="gpu"></a>
## 5. 새 실기 측정과 기존 기록

**장치**는 Apple M1 Max, Chrome 159.0.8154.113, ANGLE Metal이다. [장치 잠금과 90초 제한](../../rendering/precomputed-lighting/evidence/04/browser.mjs)을 적용했다. 실제 GPU를 사용한 헤드리스 검사이며 화면 표시 시각은 `display.unknown`이다.

### 5.1 진단 레이어를 붙인 기존 B

[실행기](evidence/01/receiver.mjs)가 [제품 호스트를 호출](evidence/01/receiver-browser.mjs)한다. 소스 변경 없이 `?layers=1`에서 같은 7.68초 입력을 240회 제출했다. 제출마다 완료를 기다리고 첫 제출과 마지막 제출의 선형 RGB를 읽었다. 여섯 격자는 모두 원본 크기였다. 아래의 첫 연결은 0부터 센 제출 번호다. 모두 16개 요청, 폐기 0건이었다.

| API와 원본 | 허용한 작업 단계 | 보류한 단계 중 주 화면 / 추정 비용 / 미측정 | 마지막 게시·연결 셀 | 첫 연결 | 연결된 제출 / 240 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [WebGPU 거대 구조물](evidence/01/receiver/webgpu-tower.json) | 45 | 86 / 108 / 1 | 4 | 51 | 189 |
| [WebGPU 검은 사막](evidence/01/receiver/webgpu-basin.json) | 67 | 40 / 132 / 1 | 6 | 51 | 189 |
| [WebGL 2 거대 구조물](evidence/01/receiver/webgl2-tower.json) | 17 | 195 / 27 / 1 | 1 | 127 | 113 |
| [WebGL 2 검은 사막](evidence/01/receiver/webgl2-basin.json) | 85 | 120 / 34 / 1 | 8 | 18 | 222 |

`changes[].state`의 순서는 현재 수요, 누적 게시, 연결 행, 누적 폐기다. 이 기록에서는 진행한 10단계당 한 셀이 게시됐다. 장치 완료 시각과 게시 시각의 차이는 따로 기록하지 않았다. 두 시점을 분리하는 시험은 [기록 장치의 다중 뷰 시험](../../../../packages/rendering/tests/hybrid-lighting/h6-session.test.ts)에서 수행했다.

| 마지막 제출 | 래스터 표면 | `c > 0` | `c ≥ 0.8` | `c > 0` 중 I 변화 | `c = 0` 중 I 변화 | `c > 0` 중 I 동일 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebGPU 거대 구조물 | 2,433,110 | 126,290 | 0 | 72,915 | 16,491 | 53,375 |
| WebGPU 검은 사막 | 1,163,097 | 73,644 | 0 | 73,576 | 36,361 | 68 |
| WebGL 2 거대 구조물 | 2,433,110 | 28,202 | 0 | 17,382 | 24,958 | 10,820 |
| WebGL 2 검은 사막 | 1,163,097 | 73,644 | 197 | 73,576 | 36,361 | 68 |

`table.zero`와 `table.positive`는 각각 `[I 동일, I 변화]`다. 한 채널이라도 디코딩한 값이 달라지면 변화로 셌다. 첫 발광·하늘은 동일했다. WebGPU의 거대 구조물에서 연결 189회, 양수 5.19%, 0.8 이상 0픽셀, I 변화 89,406픽셀은 서로 다른 질문에 답한다. 양수인 126,290픽셀 중 124,613픽셀에서 한 행이 가장 강했다. 약한 지지나 실제로 어두운 표본은 측정 정밀도에서 RGB 변화가 없을 수 있다. 개별 무변화 픽셀의 원인까지 분류하지는 않았다.

[이전 영상과 정지 실험](../../rendering/precomputed-lighting/evidence/cache/results.json)에서는 거대 구조물의 연결이 0회에서 671/720회로 바뀌었다. 이 기록의 초기 주 화면 GPU p95는 17.83 ms, 사막은 9.18 ms였다. 당시 게시 실패는 주 화면 비용과 작업 허용 여부로 설명된다. 이번 정지 검사는 장면 시간과 카메라를 고정하고 매번 완료를 기다렸다. 240회를 4초로 환산하거나 기존 영상과 이어 붙이지 않는다.

### 5.2 반사만으로도 앞면 가중치 0인 픽셀이 변하는가

[분리 실험](evidence/01/split-browser.mjs)은 검사 전용 선언이다. `lighting.reflection`의 `environment.probes` 모듈에 `render.extend`와 `render.override`를 적용했다. 원래 `lighting.count` 하나로 제어되는 두 입력 중 `probes_count`만 별도 입력으로 연결했다. 호스트가 공개한 행의 수 또는 0을 각각 전달한다. 셰이더 코드·월드·촬영 시각을 바꾸지 않고, 매번 셀 주소·표·완료 정보를 재검사했다.

한 번의 세션에서 둘 다 사용 → 둘 다 제외 → 반사만 → 확산만 → 둘 다 사용 순서로 I를 읽었다. 처음과 마지막 I는 모든 픽셀에서 일치했다. 다음 표는 **둘 다 사용했을 때 앞면 `c = 0`인 표면**만 집계했다. 앞 세 열은 둘 다 제외한 경우와 비교한 픽셀 수다.

| 실기와 고정한 셀 수 | 둘 다 사용 | 반사만 | 확산만 | 둘 다 사용과 반사만의 차이 |
| --- | ---: | ---: | ---: | ---: |
| [WebGPU 거대 구조물 3셀](evidence/01/split/webgpu-tower.json) | 16,510 | 16,510 | 0 | 0 |
| [WebGPU 검은 사막 6셀](evidence/01/split/webgpu-basin.json) | 36,361 | 36,361 | 0 | 0 |
| [WebGL 2 거대 구조물 1셀](evidence/01/split/webgl2-tower.json) | 24,958 | 24,958 | 0 | 0 |
| [WebGL 2 검은 사막 6셀](evidence/01/split/webgl2-basin.json) | 36,361 | 36,361 | 0 | 0 |

이 조건에서 반사 입력만으로 해당 I 변화를 전부 재현했다. [상자 반사](../../../../packages/rendering/src/lighting/policy.ts)의 감쇠와 가시성은 앞면 확산의 삼선형 지지와 다르다. 따라서 확산의 `c`를 전체 간접광의 적용 여부로 해석하면 반사 효과가 누락된다. 두 실험의 게시 수가 다른 경우가 있다. 특히 위 3셀의 16,510개와 앞 절 4셀의 16,491개는 다른 표본이다.

**추가 대조의 한계.** WebGPU 거대 구조물의 4셀과 정확히 맞추려던 별도 실행 두 번은 400·640회 후 각각 3셀에서 멈춰 비교에 실패했다. 첫 제출도 읽고 제외 상태까지 반복하는 추가 실험은 360회 동안 게시 0건이었다. 이후 재시도는 다른 작업이 장치를 사용해 잠금 대기 중 종료됐다. 이 실행들은 표에 합치지 않았다. 해당 부하에서 허용이 막힌 구체적인 원인은 별도 기록이 없어 미판정이다.

### 5.3 얇은 벽의 가림

[기존 검은 차단판 시험](../../rendering/precomputed-lighting/evidence/04/chamber.mjs)을 새로 실행했다. 1920×1080 중앙 64×64에서 직접광이 닿지 않는 표면을 관찰했다. 두께 0.02 m의 벽을 열고 닫아 점광원 160 cd와 소등의 선형 간접 휘도 차이를 비교했다. 두 API에서 열린 차이 1.547122, 반복 잡음 0을 확인했다.

| 모드 | 닫힌 차이 | 닫힘 / 열림 | 근거 |
| --- | ---: | ---: | --- |
| `moments` | 0.00124323 | 0.08036% | [WebGPU](evidence/01/chamber/webgpu-moments.json) · [WebGL 2](evidence/01/chamber/webgl2-moments.json) |
| `distance` | 0 | 0% | [WebGPU](evidence/01/chamber/webgpu-distance.json) · [WebGL 2](evidence/01/chamber/webgl2-distance.json) |

네 경우 모두 이 시험의 5% 상한을 통과했다. 첫 유효 행으로 측정한 기존 격자의 단일 장벽이다. 이동한 캡처가 벽을 관통하는 문제나 복잡한 지형 전체의 누광은 별도 시험이 필요하다.

<a id="lattice"></a>
## 6. 16셀을 모두 준비해도 남는 문제

[CPU 검산기](evidence/01/lattice.mjs)가 원본 두 관측에서 오프라인 실행기의 중심 광선을 새로 구해 [저장된 입력](evidence/receivers.json)의 작업 키와 적중 수를 확인했다. 앞면 허용 오차 0.02 m, 가시성 1, 선택한 셀 전부 준비를 가정했다. 기본 후보와 4,096개 표본의 순위는 다시 구했고, 회전 상자 두 조건은 저장된 주소를 사용했다. [결과](evidence/01/lattice.json)는 **네 조건 × 두 관측** 모두 기존 양수·0.8 이상 개수와 일치했다.

| 16셀 조건 | 거대 구조물 양수 / 2,433,109 | 0.8 이상 | 검은 사막 양수 / 1,163,085 | 0.8 이상 |
| --- | ---: | ---: | ---: | ---: |
| 기본 `base` | 163,618 | 143 | 513,073 | 0 |
| 회전 상자 `obb` | 3,644 | 0 | 513,073 | 0 |
| 기본 후보 재정렬 `rankedBase` | 210,833 | 13,539 | 807,010 | 0 |
| 회전 상자 후보 재정렬 `rankedObb` | 268,562 | 13,795 | 807,010 | 0 |

- **후보의 한계**가 크다. 거대 구조물의 기본 16셀에서 7개는 어떤 면에도 기여하지 않았다. 표면 2,267,054픽셀이 범위 밖, 2,437픽셀이 방향 검사에서 탈락했다. 상자만 회전시키면 미사용 셀이 12개로 늘었다. 사막에서는 순위를 바꾸면 양수 면적이 늘지만 신뢰도 최댓값은 0.749682에서 0.585679로 낮아졌다.
- **같은 후보를 더 완성해도 신뢰도가 내려간다.** 사막의 기본 순서에서 처음 8셀과 16셀을 비교했다. 양수 73,646 → 513,073, 0.8 이상 193 → 0, 가중치가 감소한 픽셀 3,867개다. 왼쪽 위가 원점인 `(1293, 457)`에서 2·4·8 m별 가중치는 `[0, 0.805108, 0.684735]`에서 `[0.084095, 0.805108, 0.684735]`로 바뀌었다. 4 m의 값은 남아 있지만 복원식은 2 m의 0.084095를 택한다.
- 거대 구조물도 기본 8 → 16셀에서 22,342픽셀의 가중치가 감소했다. 호스트 상한을 넘어 **가상으로** 16 → 32셀을 넣으면 양수는 163,618개 그대로이고 0.8 이상은 143 → 0이다. GPU에서 32셀을 구동한 결과는 없다.
- CPU 중심 광선과 GPU 래스터의 적중 수 차이는 각각 1·12픽셀이다. 이는 두 집합의 크기 차이다. 일치하지 않는 픽셀의 정확한 위치와 알파·경계 원인은 아직 분리하지 않았다. 사막 8셀의 CPU 193개와 WebGL 2의 197개도 별도 관측이다. 가장 촘촘한 유효 계층 자체가 달라질 수 있어 가시성 1의 결과를 실기 신뢰도의 상한으로 쓸 수 없다.

<a id="lifecycle"></a>
## 7. 편집과 결과 판정의 빈틈

- **판과 주소.** `lighting.projector`가 절단·문서 변화, 원래 광원, 즉시 반영 항목을 제외한 입력을 의존 키로 묶는다. `lighting.host`는 여기에 조명 설정과 검사 레이어 여부를 더한다. 키가 달라지면 `pool.invalidate(undefined, …)`로 전체를 무효화한다. [`lighting.impact`](../../../../packages/rendering/src/lighting/cache-edits.ts)의 부분 영향 계산과 표현 쪽 의존 그래프는 이 경로에 함께 연결돼 있지 않다.
- **중복 기여.** `rasterBindings`가 광원을 공급하면 `lighting.staticLocal`은 0이다. 캡처에서 지역 광원을 다시 더하지 않는다. `survey.seam`은 즉시 입력으로 분류된다. `gain`처럼 입력만 바뀌는 경우와, 태양 방향·가림·발광이 변하는 경우에 어떤 거리·SH·반사를 재사용할지는 항별로 확인해야 한다. 직접 반응과 주변 면의 간접 반응은 별개의 증거가 필요하다.
- **원복과 뷰.** [1슬롯 검산](evidence/01/composition.mjs)에서 좌우가 같은 주소를 요청해 수요 1건을 만들었다. 한 뷰를 닫은 뒤 편집하고 값이 같은 원래 판 이름으로 돌아와도 이전 작업의 완료는 거절됐다. 새 완료도 게시 전에는 조회되지 않았고 게시 1회 후 마지막 뷰를 닫자 슬롯이 0개가 됐다. [세션 시험](../../../../packages/rendering/tests/hybrid-lighting/h6-session.test.ts)은 마지막 필터 중 장치 손실과 늦은 완료를 재현한다. 기록 장치에서 주입한 시간과 손실이다.
- **제품 경로.** [독립 실행본](../../../../examples/rendering/spatial-scan/project.tsx)과 [공통 화면](../../../../examples/rendering/spatial-scan/hybrid-view.tsx)은 `direct`와 `hybrid`를 선택한다. [측정 실행기](../../rendering/precomputed-lighting/evidence/03/run.mjs)는 A·B만 허용한다. [`metrics.validatePolicy`](../../../../packages/rendering/src/lighting/metrics.ts)는 첫 직접 제출과 준비 중인 행을 남기고 실제 B 채택을 요구한다. 직접 제출만 남으면 `policy.incomplete`, V를 B로 제출하면 `policy.mismatch`다. 요청 정책, 채택한 프로그램, 실제 조명 공급자, 준비·미지원·임시 대체 사유를 각각 기록할 자리가 필요하다.
- **검사 경로.** [기존 셀 제외 검사](../../rendering/precomputed-lighting/evidence/cache/check.mjs)는 빌드 때 소스의 `inputs(cells, …)`를 `globalThis.withholdCells` 조건으로 치환한다. 해당 결과는 원인 조사용으로 보존한다. 이번 무수정 B는 시작과 종료의 비교이고, 반사 분리는 검사 전용 문서다. 두 결과 모두 정식 제품 제어로 동일한 게시·이력을 고정해 제외 → 사용 → 제외 화면과 선형 전체광까지 재현하는 인수 시험과 구별한다.

<a id="handoff"></a>
## 8. P0~P5별로 02 Max가 결정할 것

아래는 [개발 계획](development.ko.md#phases)의 단계에 맞춘 설계 질문이다. `lighting.receivers`와 `lighting.history` 같은 이름은 [제안 단계의 후보](proposal.ko.md#authoring)다. 새 문법을 정하기 전에 현재 선언을 펼쳐 한 역할만 바꾼 대조군을 만든다.

| 단계 | 재사용할 경계 | 가장 작은 실패와 미확인 범위 | 02에서 먼저 고정할 시험 |
| --- | --- | --- | --- |
| P0 수신면 | `observation.pin`·`match`, `representation.compile`·`plan`·`open`, `lighting.projector` | 같은 판의 메시 면 ID와 복셀 투과율은 서로 대체할 수 없다. 현재 두 장면의 깊이와 원본 면을 잇는 경로가 없다. | [관측·표현 검사](#replay). 깊이·법선·피복·원본 면·오차·지연·권한을 어떤 단위로 묶을까? 얇은 경계의 두 면과 자료 미도착을 분리하고 첫 제출을 보존한다. |
| P1 순서 | `lighting.refresh`, 기존 `demand`와 `lighting.cache`, 표현별 작업 비용 | 16개에서 자른 뒤 재정렬하면 제외된 주소를 되살릴 수 없다. 높은 가중치 합에는 같은 면적이 중복될 수 있다. | [격자 검사](#lattice). 동일 후보와 16셀에서 기존 순서, 합, 추가 면적/비용을 비교한다. 60픽셀 중복과 새 30픽셀, 비용 미상, 동률, 다른 뷰 기한, 넘친 요청의 재시도를 어떻게 처리할까? |
| P2 배치 | `lighting.volume`, `representation.augment`·`replace`, `lighting.visibility` | 회전 상자만 쓴 거대 구조물의 양수는 3,644픽셀이다. 상자에 맞은 점과 빛을 받을 면은 다르다. | 같은 수신면·순서·개수에서 배치만 바꾼다. 원본 분할·방향·계층·국소 좌표로 주소를 만들 때 변위·LOD·알파·장벽의 오차 한도와 재사용 중단 조건은 무엇인가? |
| P3 복원 | `lighting.irradiance`, `probe.irradiance`, [기존 표면 슬롯](../../../../packages/rendering/src/features/lighting/shade.ts) | 사막 한 픽셀의 0.805108 → 0.084095 하락. 공급자 ID를 바꾸면 검사 실패. | 빈 지분만 부모가 맡도록 기준 면적을 언제 정할까? 미관측·부분 지지·암실의 `c=0, 0.5, 0.75, 1`과 조도를 독립 계산한다. 표시와 검사가 같은 복원 함수를 쓰도록 한다. |
| P4 광량과 게시 | `lighting.capture`·`reflection`·`impact`, `program.affected`, 읽기·쓰기 행과 티켓 | 권한이 살아도 선택 페이지가 사라질 수 있다. 확산 지지 0에서도 반사로 I가 변한다. | [분리와 차단판 검사](#gpu). 거리·SH·반사의 의존 판과 세대를 어떻게 묶을까? 마지막 면·필터 누락, 광원만 편집, 이전 세대 도착, 16셀·32행 초과, 셀 제외와 원복을 구분한다. |
| P5 제품과 수명 | `render.compose`·`define`·`override`·`remove`, `representation.stream`, `lighting.memoryBudget`, 공통 뷰 | 준비한 표시 선택이 다음 요청에서 만료될 수 있고, V는 현재 실행기에서 선택할 수 없다. 두 시스템의 합산 상한과 실제 표시는 미검사다. | 두 뷰의 요청을 언제 합치고 누구의 제출까지 자원을 보존할까? 선택 이력만 제거해도 월드 셀은 유지한다. 두 호스트 × 두 API에서 권한 철회·장치 손실·입력 지연·메모리 압박·대체 경로를 시험한다. |

**우선순위.** 02의 첫 검산 입력은 같은 판의 두 뷰와 미도착 GI 한 건이다. 그림을 먼저 제출하고 승인된 `current`만 읽는 경계를 결정한다. 이어서 사막 한 픽셀과 반사만 남은 픽셀을 고정한다. 기존 역할의 매개변수로 설명하기 어려운 의미만 `render.defineFeature`와 `render.parameter`로 선언하고, `lighting.compose`와 기존 투영기에 다시 합성할 수 있는지 확인한다. 장치·임대·시계·큐는 호스트에 남긴다.

<a id="replay"></a>
## 9. 실행 명령과 판정 범위

저장소 루트에서 [개발 계획의 확인 명령](development.ko.md#checks)을 실행했다. 표현 작업본은 `.worktrees/virtualized-representation-03`이다. 아래의 검산은 기존 파일을 덮어쓰지 않는다.

| 실행한 기존 검사 | 실제 결과 |
| --- | --- |
| 두 루트에서 `get api`와 `describe api` | [공개 경로 표](#scope)와 일치. 반대편 전용 모듈과 함수 조회는 예상한 미등록 거부 |
| `fixtures/02/observations.mjs`, `composition.mts --require-units` | 시각 14,400건, 9영역, 문서 4개 × 기록 프로필 2개 통과. 단위 누락 0 |
| `gates.mjs`, `lifecycle.mjs`, `light.mjs` | 720프레임·여섯 격자·표시 미확인 거부, 네 프로필·편집 12건, 균일 하늘·SH·가림·잔차와 보관한 6,520,832경로 메타데이터 검산 통과 |
| `evidence/03/reference.mjs --observation tower` | 시드당 629,145,600경로 계획 출력. 아래 보관본 검산과 구분 |
| 주 루트 `hybrid-lighting/h*.test.ts`와 `trace-policy.test.ts`, 별도 루트 `representation-*.test.ts` | 각각 67/67, 76/76 통과. 통합 빌드의 회귀 여부는 미확인 |

**저장 자료와 소스 대조**

```sh
e=docs/features/virtualized-gi/v1/evidence/01
v=.worktrees/virtualized-representation-03
node "$e/check.mjs"
node "$e/check.mjs" --bundle
node "$e/scope.mjs" "$v" | diff -u "$e/scope.json" -
node --import tsx "$e/composition.mjs" | diff -u "$e/composition.json" -
TSX_TSCONFIG_PATH="$PWD/$v/tsconfig.json" node --import tsx "$e/representation.mjs" | diff -u "$e/representation.json" -
node --import tsx "$e/lattice.mjs" | diff -u "$e/lattice.json" -
node --import tsx "$e/observations.mjs"
node --import tsx "$e/observations.mjs" artifacts/hybrid-lighting/04 | diff -u "$e/observations.json" -
```

[검산기](evidence/01/check.mjs)는 원본 키, 격자, 연결 횟수, 셀과 작업 수, 픽셀 합계, 분리 실험과 벽 비율을 저장된 수치에서 다시 구한다. `--bundle`은 진단용 두 번들을 메모리에서 다시 만들어 실기 기록의 해시와 대조한다. `scope.mjs`의 차이는 작업본과 색인이 바뀌면 발생할 수 있다. 변경한 파일과 실행한 판을 먼저 대조한다. `observations.mjs`의 마지막 인자는 대형 보관본이 있을 때만 쓴다. 인자를 생략한 영수증 검산과 보관본까지 읽은 검산을 모두 실행했다.

**실기 재현**

```sh
e=docs/features/virtualized-gi/v1/evidence/01
b=docs/features/rendering/precomputed-lighting
mkdir -p artifacts
out=$(mktemp -d "$PWD/artifacts/vgi-01.XXXXXX")
node --import tsx "$b/evidence/04/replay-build.mjs" "$out/chamber-web" chamber
node --import tsx "$b/evidence/04/chamber-run.mjs" "$out/chamber-web" "$out/chamber" webgpu,webgl2 moments,distance
node --import tsx "$e/receiver.mjs" "$out/receiver"
node --import tsx "$e/receiver.mjs" "$out/split" webgpu,webgl2 tower,basin split
```

기기 부하에 따라 허용 시각·연결 횟수·완료 묶음이 달라진다. `split`은 이번 대조의 셀 수에 도달하지 못하거나 비교 도중 게시된 행이 달라지면 실패한다. 표본을 임의로 예열하거나 서로 다른 실행의 수치를 이어 붙이지 않는다.

**문서와 증거 검사.** `node "$e/check.mjs" --bundle`에서 표의 수치와 두 진단 번들 지문이 일치했다. `node_modules/.bin/prettier --check "$e"/*.mjs`와 v1 관련 링크 및 앵커 검사가 통과했다. `node --import tsx --test tests/docs.test.ts`는 착수 시 3건 통과, 분석 작성 후 재실행 시 2건 통과와 1건 실패였다. 후자의 누락 목록에는 분석 중 추가된 `human-modeling/contract*.ko.md` 네 문서만 있었다. 다른 피처의 색인은 변경하지 않았다.

**남은 판정.** 실기에서 두 호스트의 조작과 첫 표시, 두 뷰 동시 실행, 장치 손실, 새 셀 배치와 이력, 균일 하늘·축 방향 복원은 이번에 측정하지 않았다. [품질과 성능 목표](verification.ko.md#quality)인 독립 분모의 2초 내 90% 수렴, A 대비 간접광 오차 20% 개선, 네이티브 FHD 이상에서 두 API 각각 실제 60 fps, 주 화면·갱신 GPU p95 12·2 ms, 추가 동시 사용 128 MiB는 이후 통합본으로 판정한다. 다음 산출물은 [02 Max](prompt.ko.md#design)의 `contract.ko.md`와 `fixtures/02/`다.
