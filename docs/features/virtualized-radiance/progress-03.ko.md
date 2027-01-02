# Virtualized Radiance · 03 Ultra 구현 및 검증 기록

2027-01-01 · 기존 `virtualized-radiance-03` 워크트리 · [설계](contract.ko.md) · [계획](development.ko.md) · [인수 기준](acceptance.ko.md) · [실행 가이드](../../guides/rendering/radiance.ko.md)

**P0~P4를 독립 기준 장면과 합성 입력으로 연결했다.** 두 창의 점등 위치만 바꾸면 원경 평균은 5로 유지되고 거울은 10에서 0으로 변한다. 같은 규칙을 두 전시장에 적용하고 13만 개 이상의 원천에서 집계와 개별 계산을 비교했다. 후속 구현에서 [FHD 수광면과 GI](screen-03.ko.md)를 한 판으로 계산하고, [전체 픽셀을 해석해와 대조](screen-film-03.ko.md)했다. [장치 손실](recovery-03.ko.md), [에디터와 독립 실행 편집](screen-hosts-03.ko.md), [연속 제출](continuous-03.ko.md)도 검증했다. [후속 회귀와 판정 범위](#closure)에 완료와 미판정을 구분했다.

[제안 원문](original.ko.md)과 [단위 결정](proposal.ko.md#field-review), [첫 리뷰](review.ko.md), [이전 검산](verification.ko.md), [단일 대역 기준](acceptance.ko.md#band-results)을 유지했다. [서울 원본](references/seoul-panorama.png)과 [공간 설계](seoul-space.ko.md), [치수](seoul-dimensions.ko.md)는 보존했다. 서울 지형·건물·도로를 만들거나 복원하지 않았다. S01·S02의 서울 시각 판정은 요청에 따라 보류했다. 04와 05는 시작하지 않았다.

## 변경과 진행 순서

기준은 Virtualized Field가 들어온 `544d7c20`이다. 직전 작업의 소스, 시험, 설계와 레퍼런스를 `abd9ffbb`에서 먼저 보존했다. 표의 건수는 각 시점에 실행한 관련 시험이다. 최초 인계 시점의 회귀는 엔진·CPU 301건, 네이티브 장치 99건, CLI 4건을 통과했고 실패·취소·건너뜀은 0건이었다. 문서 상대 링크 검사는 별도의 기존 실패가 있다. 이후 시험을 추가해 후속 회귀는 건수가 다르다. [기존 회귀의 진단값과 실제 생략 범위](checks-03.json)는 별도 실행의 TAP 출력 중 시험별 JSON과 요약을 모은 것이다.

| 단계 | 구현 및 대표 변경 파일 | 당시 확인 |
| --- | --- | --- |
| P0 · `6296795f` | [engine.ts](../../../packages/rendering/src/engine.ts), [field-program.ts](../../../packages/rendering/src/radiance/field-program.ts), [시험](../../../packages/rendering/tests/radiance/field-program.test.ts). Field의 정의·파생·지점 관측·컴파일·읽기에 패널 중심과 같은 판의 차폐를 연결했다. 부모·공급자 권한과 버전도 검사한다. | 22건 통과. F01~F03, 측광 호환, 표본과 가림, 지분을 재검사했다. |
| P1 · `6b3ea504` | [hierarchy.ts](../../../packages/rendering/src/radiance/hierarchy.ts), [저장소](../../../packages/rendering/src/radiance/hierarchy-store.ts), [상주](../../../packages/rendering/src/radiance/hierarchy-tiles.ts), [scale.ts](../../../packages/rendering/src/radiance/scale.ts). 고정 ID의 대역별 면적 모멘트, 방향 투영과 수신면 구적을 구분한다. | 24건 통과. [생략한 범위와 손익분기](scale-03.ko.md), [원시 측정](scale-03.json). |
| P2 · `929be76b`, `654446eb` | [transport.ts](../../../packages/rendering/src/radiance/transport.ts), [매질](../../../packages/rendering/src/radiance/transport-medium.ts), [수신면](../../../packages/rendering/src/radiance/transport-gi.ts), [Field 연결](../../../packages/rendering/src/radiance/field-transport.ts). GI 주소별로 1회 반사한 간접 복사조도만 게시한다. | 최초 20건 통과, 외부 배광 1건 건너뜀. 파일 확보 후 광학 5건 통과. [수송 시험](transport-03.ko.md)은 GI 생산자 추가 후 8건 통과. |
| P3 · `dc06970e`, `74a74d5f` | [field-stream.ts](../../../packages/rendering/src/radiance/field-stream.ts), [이동 입력](../../../packages/rendering/tools/radiance-motion.ts). 한 월드의 여러 뷰를 함께 게시하고 새 판은 이전 작업과 관측 캐시를 만료시킨다. | 15건 통과. [10 km² 이동·재진입·정전 및 1천~1천만 규모](motion-03.ko.md). |
| P3·장치 · `62cc4835`, `c6b3b427`, `11674f3c` | [기준 장면](../../../examples/rendering/radiance-band/scene.ts), [에디터](../../../packages/editor/src/main.tsx), [대역 적분](../../../packages/rendering/src/radiance/device.ts), [페이지 평균](../../../packages/rendering/src/radiance/device-scale.ts), [광로 합성](../../../packages/rendering/src/radiance/device-transport.ts). | [두 호스트 × 두 백엔드](device-03.ko.md) 각각 45개 판, [대규모 평균](device-scale-03.ko.md) 24개, [구간 광수송](device-transport-03.ko.md) 96개 선형 값. |
| P4 · `26b4f352`, `16c77aa7`, `c61d0cc3` | [영속 페이지](../../../packages/rendering/src/radiance/hierarchy-pages.ts), [선택](../../../packages/rendering/src/radiance/execution.ts), [방향별 세분화와 표본](../../../packages/rendering/src/radiance/angular.ts). 기존 Representation 계획기로 같은 관측의 경로를 바꾼다. | 우선 13건 통과. 편집·취소·미확정 반례 수정 뒤 관련 시험 28건 통과. [전략별 원시값](policy-03.json)과 [별도 공간 재사용 실험](research-03.ko.md). |
| 장치 경로 보강 · `91d43170`, `fcd623c6` | [계층 계획기](../../../packages/rendering/src/radiance/hierarchy-plan.ts), [GI 수신면 패스](../../../packages/rendering/src/radiance/device-receiver.ts). 실측으로 선택한 전수·타일 요약 경로를 새 장치에서 실행하고, 실제 수신면에서 직접광과 반사광을 분리했다. | [GPU 자동 선택](device-scale-03.ko.md), [GI 주소 4개와 장치별 11개 판](device-receiver-03.ko.md). |
| 통합 · `34bb38b9`, `8b565078`, `241d93f6` | [장치 시험 순서](../../../packages/rendering/tests/gpu/field.test.ts), [전시장 판정](../../../packages/rendering/tests/radiance/field-program.test.ts), [예제 색인](../../../examples/catalog.json), [CLI 시험](../../../packages/cli/tests/example.test.ts). | 판정 문턱과 권한 회귀, 에디터·CLI·독립 실행 진입점 확인. |

## 관측의 의미와 책임

- [Virtualized Field](../virtualized-field/contract.ko.md)가 공간, 단위, 대역, 기저, 관측 권한과 시각을 정한다. 입력은 m 좌표에서 정의한 대역별 복사휘도 W/(m²·sr)다. 패널 안에서는 중심값을 일정하게 사용하며 위치와 앞면 방향은 선언된 기하에서 온다. 여러 대역은 각자 구한 뒤 중복이 없는 경우에만 합산한다. 연속 스펙트럼을 복원하지 않는다.
- 한 벽에 도달하는 복사조도는 W/m²다. 반사 관측은 원래 방향으로 다시 질의한다. 소광은 m⁻¹, 구간 투과율은 무차원이다. 기존 IES, cd/m², lx는 별도 측광 공급자에서만 읽는다. 물리 단위가 맞지 않는 입력은 거부한다. 수광면과 방향별 오차의 키도 별개다.
- [실행 계획](runtime.ko.md)의 합산 오차는 주어진 모형의 전수 계산을 기준으로 한다. 예를 들어 계층의 수신면은 원천 중심점 구적과 비교한다. 실제 유한 면의 면적분 오차까지 이 상한에 포함하지 않는다. 판정 문턱을 걸치는 범위는 Field의 `decide`가 같은 관측으로 다시 검사한다.
- [GI v1](virtualized-gi.ko.md)의 기존 슬롯과 게시·지지율 계산을 보존한다. 새 간접광은 같은 판·면·대역의 `indirect.diffuse`로 구분한다. GI와 패널 반사를 겹쳐 제출하면 거부한다. 기존 GPU 혼합 출력이나 조도를 방사량으로 읽지 않는다. GI v1의 04 종료 및 후속 검증 판정은 그대로다.

<a id="policy"></a>

## 선택한 전략과 기각한 조건

**기준을 공유해도 입력마다 비용 순위가 달랐다.** [대규모 CPU 비교](scale-03.ko.md)는 131,072개 원천 중 가림 경계 64개를 개별 평가하고 131,008개를 생략했다. 방향별 전수와 집계가 모두 522,257 W/sr였다. 가림 준비·갱신·호스트 복사·오차 검사·질의를 포함한 정적 반복 비용 중앙값은 각각 12.5242 ms와 0.1311 ms였다. 추가 생성·초기 복사는 18.4300 ms였다. 동일 입력에서 비용을 회수하는 시점은 약 2회로 추정했다. GPU 전송은 [별도 실험](device-scale-03.ko.md)에서 쟀다.

가림이 원천마다 번갈아 바뀌면 전수 15.7631 ms, 계층 18.0601 ms로 역전됐다. 이때 전수를 선택했다. 11만 개의 전체 소등에서도 부분 편집 80.369 ms, 재생성 15.691 ms가 한 차례 관측됐다. 장치 프로필과 전체·변경 수가 일치하는 측정이 있고 임시 저장량이 충분할 때만 전체 교체를 선택한다. 위 숫자를 다른 장치에 기본값으로 넣지 않았다.

[작은 관측의 비교 프로그램](../../../packages/rendering/tools/radiance-policy.ts)은 시드 703으로 64개 창을 8개씩 묶었다. 기준값은 51.67708333 W/(m²·sr)이다. 매 방법을 예열하고 순서를 바꿔 512회씩 3회 실행했다. 공통 선언을 연 뒤 방향 응답까지 준비한 16.6185 ms는 분리했다. 아래 시간에는 각 호출의 계획 선택을 포함하며 캐시 행은 우선 한 번 채웠다.

| 방법 | 512회 중앙값 ms | RMSE W/(m²·sr) | 03 판정 |
| --- | ---: | ---: | --- |
| 전수 | 13.9412 | < 10⁻¹⁰ | 개별 계산으로 복귀하는 기준 |
| 그룹 평균과 잔차 상한 | 11.6572 | < 10⁻¹⁰ | 이 입력의 첫 자동 선택 |
| Lightcuts의 오차별 분할을 적용한 이진 계층 | 14.1335 | < 10⁻¹⁰ | 조건부 사용. 이 관측에서는 전수보다 느렸다 |
| 같은 관측 캐시 | 11.3313 | < 10⁻¹⁰ | 같은 판 재방문에서 선택 |
| 발광량·면적 중요도 표본 | 11.7935 | 13.3841 | 미리보기 전용 |
| 표본 재사용 | 10.5419 | 3.9400 | 미리보기 전용. 확정 상한 요청에서 제외 |

- [DDGI의 공간 보간과 Radiance Cascades의 두 구간 합성](research-03.ko.md)은 시험한 분해능에서 확산 상대 합오차 48.89%, 49.50%로 기각했다. 동일 판의 반복 질의를 저장하는 Radiance Caching 실험은 264회 중 132회 적중했고 값 차이가 없었다. 이 결과는 구현한 연산과 입력에만 적용한다. 원 논문의 전체 알고리즘, 학습 캐시와 하드웨어 광선 질의는 평가하지 않았다.
- [영속 캐시 시험](../../../packages/rendering/tests/radiance/band-cache.test.ts)의 원천 1,000개는 90,320 B였다. 해당 열기 순서에서 적중 1, 미적중 3, 퇴거 1, 재구성 1, 종료 시 고정 0이다. 대역·기저·단위·버전·손상 검사를 거친 불변 바이트만 공유한다. 소유자 권한은 읽을 때마다 별도로 확인한다.
- 시간·메모리·지원 기능·전환비가 맞지 않으면 그 경로를 거부한다. 선택 가능한 것이 없으면 `bandExecution`은 `unresolved`를 반환하고, 자동 타일 패스는 생성을 거부한다. 비용은 호출자가 공급한 비교 가능한 실측 프로필에 의존한다. 여섯 경로 비교는 CPU에서 준비한 응답을 대상으로 한다. 별도로 실기에서 측정한 전수와 균일 가중 페이지 평균을 비교해 두 백엔드 모두 이번 추가 실행에서 요약을 선택했다. [새 장치에서 재생한 결과](tile-policy-03.json)도 기준과 일치했다. 패스를 생성한 뒤의 동적 장치 전환은 다루지 않는다.

<a id="acceptance"></a>

## 인수 항목별 근거와 남은 한계

| 인수 항목 | 확인한 값과 동작 | 범위와 남은 조건 |
| --- | --- | --- |
| F01~F03, T01~T04 | 전방 1의 적분 π, 대역 0.4+0.6, 완전 차폐 0, 대칭 절반 차폐 ½, 방향 교체, 면 분할 1·4·64, 화면 밖 원천 소등. 벽 CPU 3.7613734423, GPU 3.7613735199 W/m². | 측광 공급자와 방사량 공급자를 구분했다. 평행한 수광면은 [화면 선언](screen-03.ko.md)을 사용한다. 일반 메시와 모든 재질에 대한 보장은 없다. |
| T05~T06, T09 | 0.08 두 항을 0.1로 생략하지 않는다. 12의 ¼주기 셔터 평균은 3이다. 순서가 뒤집힌 게시, 잘못된 세대, 손상된 저장소, 용량 부족을 거부했다. | 셔터·교체·권한은 축소 입력과 기존 회귀에서 대조했다. 두 백엔드에서 [장치를 두 번 교체](recovery-03.ko.md)했다. 복구·복전 시 FHD 네 성분의 최초 대비 차이는 0이었다. |
| F04, T07~T08 | 광학 두께 ln 2에서 투과율 ½. 직접 5, 산란 1. 25% 유리에서 직접 1.25. 0.5 m 차폐 앞쪽 산란만 약 0.31821이 남았다. 120틱 이동 차폐와 거친 반사, 순서 교체 4와 4.5, ¼픽셀 질량을 검사했다. | 장치 수송 최대 차이는 4.77×10⁻⁷ W/(m²·sr). CPU 거친 반사는 각도 필터, 유리는 직진 투과, 산란은 주어진 입사 평균에 대한 1차 계산이다. [관측자 앞의 균일 매질](screen-03.ko.md)은 FHD 직접광·GI·거울의 합계에 적용했다. 공간적으로 변하는 다중 산란·다중 반사는 별도다. |
| G01~G03 | 지지율 0·0.5·0.75·1에서 각각 2·4·6.5·0. 화면 ¼ 보충 시 9.875. 실제 주소에서 반사율을 절반으로 줄이면 대역 간접광도 절반이 됐다. 기존 96×96 GPU 시험에서 지지 픽셀 8,086, 잘못된 소유자 0, GI 연결·해제 시 직접광 차이 0. | [장치에서 직접 2.25682402, 간접 0.45825350 W/m²](device-receiver-03.ko.md)를 분리했다. 실제 주소 4개로 계산한 한 지점에서 최대 오차 4.28×10⁻⁷ W/m², 지지율 오차 0이었다. 추가로 45개 주소의 [전체 화면 1회 반사](screen-film-03.ko.md)를 검사했다. |
| T10, R01 | 10 km²에 정적 원천 10만과 이동 원천 1만, 편집·재진입, 구역 소등 0, 복전 1.58755 W/m². 정적 1천만 개 숫자 저장소 967,772,160 B. 별도 GPU 시험은 131,072셀 전수와 페이지 평균이 일치했다. 최초 전송 524,288 / 2,048 B, 첫 페이지 변경 2,048 / 4 B, 무변경 0 B. | 정수 입력의 균일한 가중 평균이다. 방향별 그림자 1천만 개, 복잡한 기하, 실제 버스 전송 패딩, 드라이버 전체 상주량, 10% 표시 성능 향상은 미판정이다. |
| S03 | 두 전시장에 같은 선언과 창을 배치하고 한쪽만 외부 표본 공급자로 교체했다. 문턱을 가로지르는 상한은 판단을 보류하고 전수 계산 후 결정했다. 공급자 원복과 다른 월드 격리를 확인했다. | 합성 실내 센서 기준이다. 두 호스트의 편집 확인은 [두 창 장면](device-03.ko.md)에서 했다. 전시장 콘텐츠나 관객 검사는 수행하지 않았다. |
| S01·S02, 전체 표시 | [서울 공간 자료](seoul-space.ko.md)는 설계로 유지했다. | 서울 연속 장면과 관객 검사는 별도 보류다. [오프라인 두 시드](film-03.ko.md), 각 API 720회 제출 × 3회 및 60초 정지는 수행했다. 물리적인 고유 표시, 입력→표시 p95, 1440p·4K 목표는 미판정이다. |

## 재현 명령과 실제 결과

Apple M1 Max · macOS arm64 · Node v22.16.0. 그래픽 수치는 각각의 문서에 적은 실행에서 왔다. [첫 장치 원장](device-03.json)과 [통합 재실행 원장](checks-03.json)의 시간은 별도 표본이다. 소스·시험 목록은 `git diff --name-only 544d7c20..fcd623c6`에서 확인한다. 같은 워크트리 루트의 zsh에서 실행한다.

외부 배광은 [Three.js 공개 예제에 포함된 BEGA 84659K4 Preliminary](https://raw.githubusercontent.com/mrdoob/three.js/f2b6a71bdd088d9da387fcc62802323341099b92/examples/ies/02a7562c650498ebb301153dbbf59207.ies)를 임시로 내려받아 기존 사본과 SHA-256을 대조했다. 제조사의 최종 실측 인증은 확인하지 않았다. 45°에서 C90은 2,336.5 cd, C270은 105.5 cd였다. 시험 입력은 저장소에 재배포하지 않는다.

```sh
mkdir -p /private/tmp/rad03
export EVERLIGHT_RADIANCE_IES=/private/tmp/rad03/BEGA-84659K4.ies
curl -fsSL https://raw.githubusercontent.com/mrdoob/three.js/f2b6a71bdd088d9da387fcc62802323341099b92/examples/ies/02a7562c650498ebb301153dbbf59207.ies -o "$EVERLIGHT_RADIANCE_IES"
shasum -a 256 "$EVERLIGHT_RADIANCE_IES"
# 904c25a329a1dd38d00c1c5985ec56aae9cbf43cc45a00e2d48a77de98941925

# 단계별로 실행했던 파일 집합
node --import tsx --test packages/rendering/tests/radiance/{band,field-program,field,response,sampling}.test.ts
node --import tsx --test packages/rendering/tests/radiance/{field-program,hierarchy,hierarchy-reuse,hierarchy-scale,hierarchy-workloads,scale}.test.ts
node --import tsx --test packages/rendering/tests/radiance/{field-program,optics,renderer-atmosphere,response,transport}.test.ts
node --import tsx --test packages/rendering/tests/radiance/{field-program,scale,transport}.test.ts
node --import tsx --test packages/rendering/tests/radiance/{band-cache,field-program,scale}.test.ts

# 통합 회귀 301건 통과, 실패·건너뜀 0건
node --import tsx --test --test-concurrency=2 packages/rendering/tests/radiance/*.test.ts tests/virtualized-field/*.test.ts packages/rendering/tests/{virtualized-field,virtualized-gi}/*.test.ts packages/rendering/tests/representation-*.test.ts
# 장치 99건 통과, 실패·건너뜀 0건. 두 호스트 각 백엔드의 45개 판은 별도 실행
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/{field,representation,radiance,radiance-band,radiance-gi,radiance-scale,radiance-transport,radiance-receiver}.test.ts
node --import tsx packages/rendering/tools/radiance-band-hosts.ts

# 네 비교 도구는 각자 독립 실행
node --import tsx packages/rendering/tools/scale-radiance.ts
node --import tsx packages/rendering/tools/radiance-motion.ts
node --import tsx packages/rendering/tools/radiance-policy.ts
node --import tsx packages/rendering/tools/radiance-research.ts

# 타입 검사 4건, 코어 빌드, 탐색과 CLI 시험 4건 통과
node_modules/.bin/tsc --noEmit -p packages/rendering
node_modules/.bin/tsc --noEmit -p packages/editor
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.joint.json
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm run build:core
EVERLIGHT_TEST_INDEX=dist/core/api.json node --import tsx --test packages/cli/tests/example.test.ts
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/radiance#bandExecution,@everlight/rendering/radiance#transportPass,@everlight/rendering/radiance#compileFieldScene'
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/radiance#receiverPass,@everlight/rendering/radiance#tiledBandPass'
node --import tsx packages/cli/src/main.ts describe guide 'rendering/radiance#observe'
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/radiance#bandPass'
node --import tsx --test tests/docs.test.ts
```

## 실패에서 수정으로 이어진 항목

- 가림과 발광을 분리해 꺼진 패널과 뒷면도 불투명한 동안 벽과 표본의 빛을 막는다. 같은 가중치를 평균으로 되돌리는 부동소수점 오차가 0 허용량에서 불필요한 분할을 일으켜, 동일 계수는 직접 확인한다.
- 편집 도중 기하 콜백이 다음 시각을 먼저 확정할 수 있었다. 편집 중 재진입을 거부한다. 최초 페이지 요청자의 권한만 만료되면 다른 월드는 남은 권한으로 재시도한다. 미확정 하위 범위는 성공한 생략 기록에서 뺀다. 세 반례를 수정 전 실패와 수정 후 통과로 재현했다.
- 기존 Field 장치 시험이 같은 GPU 잠금을 동시에 두 번 얻으려 해 80건이 취소됐다. 먼저 연 브라우저를 닫고 다음 백엔드를 열도록 바꿨다. 잠금 자체와 허용 오차를 유지했다. 에디터와 예제가 참조하는 소스 경로도 맞췄다.
- 초기 CLI 시험은 기존 전체 예제 수 18을 12로 예상했다. 새 항목을 등록해 19개가 된 목록과 실제 `bandPass` 호출 위치를 검사한다.
- `tests/docs.test.ts`에서 문서 루트와 목차 탐색은 통과했다. 상대 링크 검사는 기존 Composable Learning 9건, Spatial Analysis 28건, GI v1의 과거 로그 1건으로 실패했다. 14개 출발 파일은 `544d7c20`의 내용과 바이트 단위로 같고, 대상 38건은 해당 커밋에도 없다. Radiance 관련 누락은 없다. 관련 없는 문서를 수정하거나 빈 증거 파일을 만들지 않았다.

<a id="closure"></a>

## 03 재개분 · 2027-01-01

기준 커밋은 `e9100e4d`이다. 기존 두 창과 서울 원본, GI v1의 종료 기록을 보존했다. 검증용 카메라와 수광면은 합성 입력이며 04의 성능 개선 반복은 수행하지 않았다.

| 작업 | 변경 파일과 커밋 | 확인 결과 |
| --- | --- | --- |
| 장치 교체와 무효화 | [recovery.ts](../../../packages/rendering/src/radiance/recovery.ts), [두 창](../../../examples/rendering/radiance-band/scene.ts), [시험](../../../packages/rendering/tests/gpu/radiance-recovery.test.ts) · `849bc140`, `50ea7581`, `8e280c6b` | 구세대 게시 거부, 렌더러 생성 실패 시 반납, 두 번의 강제 손실을 거친 FHD 소등과 복전 |
| 독립 기준 필름 | [사각형 적분과 오프라인 필름](../../../packages/rendering/tools/radiance-film.ts), [실기 비교](../../../packages/rendering/tools/radiance-screen-film.ts) · `db634729`, `2a6dd0b5`, `e636c398` | 고정 FHD 2,073,600픽셀과 두 시드 14,400점에서 네 경로 허용치 초과 0건. 최종 두 장치 간 최대 절대 차이 4.77 × 10⁻⁷ |
| 같은 판의 수광면·GI·차폐 | [화면 경로](../../../packages/rendering/src/radiance/device-screen.ts), [GI 주소](../../../packages/rendering/src/radiance/transport-gi.ts), [시퀀스](../../../packages/rendering/tests/gpu/radiance-sequence.test.ts) · `a82b1df1`, `600c81cf` | 131,072셀, 32개 균일 패널, GI 45주소. 거리 0.4 m 차폐 뒤 0, 이동 중앙 행의 720틱 × 160점에서 잔여 신호 0 |
| 매질 합성 | [device-screen-medium.ts](../../../packages/rendering/src/radiance/device-screen-medium.ts) · `2489d7c4` | 순서 교환 시 산란 4와 4.5, 투과율 0.125 유지. 발광을 소광 입력으로 재사용하는 경우 거부 |
| 실사용 경로 | [호스트 재생](../../../packages/rendering/tools/radiance-screen-hosts.ts), [두 창 재생](../../../packages/rendering/tools/radiance-band-hosts.ts) · `e636c398`, `912c579d` | 두 호스트와 두 API에서 FHD 160개 클릭을 첫 제출에 반영. 두 창은 각 조합 45개 판과 막대의 합성 픽셀 대조 |
| 측정과 재검산 | [측정기](../../../packages/rendering/tools/radiance-continuous.ts), [검증기](../../../packages/rendering/tools/radiance-continuous-replay.ts) · `f516a892`, `3d357a8d` | 제출 11,524회. 8개 세션을 저장본으로 재검산했다. GPU 타이머 29개 누락. 별도 합성 추적의 표식과 교환 이벤트 수가 달라 표시 결과는 미판정 |

### 회귀 실행

```sh
export EVERLIGHT_RADIANCE_IES=/private/tmp/rad03/BEGA-84659K4.ies
node --import tsx --test --test-concurrency=2 packages/rendering/tests/radiance/*.test.ts tests/virtualized-field/*.test.ts packages/rendering/tests/{virtualized-field,virtualized-gi}/*.test.ts packages/rendering/tests/representation-*.test.ts
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/{field,representation,radiance,radiance-band,radiance-gi,radiance-scale,radiance-transport,radiance-receiver,radiance-recovery,radiance-screen,radiance-sequence,radiance-optical-screen}.test.ts
node --import tsx packages/rendering/tools/radiance-band-hosts.ts
node --import tsx packages/rendering/tools/radiance-screen-hosts.ts
node --import tsx packages/rendering/tools/radiance-continuous-replay.ts docs/features/virtualized-radiance/continuous-03.json.gz
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/radiance#planeScreenPass,@everlight/rendering/radiance#openFieldView,@everlight/rendering/radiance#opticalScreenPass'
node --import tsx packages/cli/src/main.ts describe guide 'rendering/radiance#screen'
```

최종 실행에서 CPU·Field·Representation·GI 회귀 314건, 장치 112건, CLI 4건을 통과했다. 세 묶음의 실패·취소·건너뜀은 0건이다. 앞의 타입 검사 네 건과 코어 빌드, 공개 API 세 항목 및 가이드 탐색, 변경한 TypeScript 파일의 서식 검사도 통과했다. 두 창 예제의 기본 진단 배율을 1로 고정해 막대가 실제 합성 화면에서도 보이게 했다. 동일한 세 위치의 초기 RGB 채널 합은 네 조합에서 모두 484·143·446이었으며 점등 교체 후 두 창이 뒤바뀌고 원복 후 처음과 일치했다.

문서 시험 3건 중 루트와 목차 2건은 통과했다. 상대 링크 검사에서 Composable Learning 9개, Spatial Analysis 28개, 기존 GI 1개가 누락됐다. 출발 문서 14개를 재개 전 `e9100e4d`와 비교해 모두 동일했고, 누락된 38개 경로는 당시 트리에도 없었다. 이번 변경의 상대 링크 누락은 없다.

[FHD 필름 생성·대조](screen-film-03.ko.md), [두 시드 시험](film-03.ko.md), [측정 세션 생성](continuous-03.ko.md)의 원본 명령과 수치는 각 문서에 기록했다.

이번 장면의 131,072개 셀은 32개 균일 패널에 속한다. 이 결과는 13만 개의 독립적인 동적 그림자, 복잡한 도시 재질이나 고유 표시 60 fps를 검증하지 않는다. 화면 전체의 기준은 고정된 노출 한 장이며 720틱의 시간 오차는 지정한 중앙 행의 표본에 한정한다. 이 구분을 유지해 03 합성 장면과 04의 기본 판정 세트를 분리한다.

## 인계

1. **03의 합성 입력**에서 이전 인계가 지정한 방향별 FHD 광수송, 대역별 GI, 얇은 벽과 이동 차폐, 선형 필름 검산, 장치 복구와 연속 원장을 구현했다. 헤드리스 환경에서 실제 모니터의 표시 시각과 누락·반복 여부를 확정할 수 없었다. 서울 장면 제작과 그 장면의 시각적 인수는 보류한다.
2. **04 Persistent**에서는 [기본 세트](acceptance.ko.md#budget)의 실기 조건을 고정한 뒤 전체 편집과 부분 편집의 역전, 얇은 차폐의 빛샘, 긴 광로의 자료 전송, 캐시 상주 비용을 우선 측정한다. [총 4개 변경안과 중단 조건](development.ko.md#measure)을 유지한다. 누락 증거를 추정치로 채우지 않는다.
3. **05 Ultra**에서는 [독립 검증 절차](development.ko.md#final)에 따라 다른 시드·역방향 이동·월드별 정전·권한 취소를 재현한다. 생략 범위의 비중복, 오차 상한, GI 지지율, 원시 전송량, 표시 간격을 실행기의 요약과 별도로 계산한다. 시각·성능·엔진 판정을 나누고 기존 GI 종료 기록은 변경하지 않는다.
