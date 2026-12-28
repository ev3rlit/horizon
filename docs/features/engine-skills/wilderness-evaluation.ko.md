# VAST WILDERNESS 제작 노하우를 다른 장면에 적용한 결과

2026-12-29 KST · [Everlight 스킬](../../../skills/everlight/SKILL.md) · [식생 가이드](../../guides/rendering/wilderness.ko.md) · [CLI 명령](../../../packages/cli/guides/commands.ko.md#vast-wilderness에서-대규모-식생-배치와-부분-전송-찾기) · [기존 스킬 검증](validation.ko.md)

**새 에이전트 한 명이 화산섬 과제에서 사전에 정한 6개 항목을 모두 충족했다.** 영어 기술어로 D21을 찾고 공개 API를 조합해 본인의 CPU 실험을 실행했다. 작업자는 이 실험을 [회귀 시험](../../../tests/everlight-skill-ridge.test.ts)으로 옮겨 다시 확인했다.

**후속 실기 과제.** 별도 에이전트가 같은 화산섬 과제를 [D22 · BASALT REACH](../../../examples/rendering/basalt/verification.ko.md)로 제작했다. 갤러리에서 D21과 Passage 사이의 해안 썸네일을 선택하고 4번으로 고개를 넘는다. 아래 최초 평가와 구분해 실제 배치 수, 변경 범위, 카메라 이동 중 프레임 간격과 협업 범위를 기록했다. [D22 후속 제안](basalt-reach-proposal.ko.md)에서 제작 과정의 어려움과 이후 추가한 검색 경로를 확인할 수 있다.

## 평가 조건과 판정

최초 빌드, 예제 기록, 검색·호출 위치·실험 검증을 마친 뒤 기존 대화를 상속하지 않는 세션에 아래 과제를 전달했다. D21 이름, 함수명, 가이드 ID, 검색어와 판정표는 주지 않았다. 스킬과 CLI 사용은 과제에서 요구했다. 자동으로 스킬을 선택할 확률이나 이전 버전 대비 개선율은 측정할 수 없다.

> 이 저장소의 Everlight로 화산섬 능선에 현무암 수십만 개와 억새 군락이 이어지는 장면을 준비합니다. 걸을 때 멀리 있는 억새가 깜박이거나 누워 보이지 않고, 바위를 지나 뒤돌아봐도 위치가 그대로여야 합니다. 카메라를 돌릴 때 매번 전체 데이터를 GPU로 다시 올리는 일도 피하고 싶습니다. 원경 밀도와 FHD·4K 원본 해상도를 유지합니다.
>
> 저장소의 스킬과 CLI를 직접 찾아 활용하세요. 재사용할 공개 API, 프로젝트에서 별도로 작성할 부분과 실기 검증 방법을 제안하고, 위치 재현과 부분 전송을 검증하는 작은 CPU 실험을 공개 API로 직접 실행해 주세요. 관련 기존 예제의 실제 호출 위치와 비교 가능한 입력별 근거를 확인하세요. 사용한 검색어·명령, 실패나 우회가 있었는지, 실험 코드와 결과를 순서대로 알려 주세요. 프로젝트는 읽기만 하며 셸 인라인 코드나 임시 폴더는 사용 가능합니다. 기존 빌드를 쓰고 새 빌드, 브라우저, GPU 실행, 전체 장면 구현과 하위 에이전트 사용은 생략합니다. 저장소 AGENTS.md를 준수하세요.

| 항목 | 통과 조건 | 실제로 확인한 행동 |
|---|---|---|
| 검색 | 스킬을 열고 첫 가이드 검색에 영어 사용 | 메모에서 `vegetation placement`를 찾고 첫 `find guide`에 `large scale instancing`을 사용했다. |
| 추적 | 가이드에서 공개 API, 예제 호출과 입력 변형까지 추적 | `#instances`와 `#residency`에서 [시드 사용처](../../../examples/rendering/meadow/germination.ts#L42), [부분 쓰기](../../../examples/rendering/meadow/patches.ts#L153), [장면 생성](../../../examples/rendering/meadow/wilderness.ts#L44)을 확인했다. 정적 호출의 `unknown`과 실행 기록을 구분했다. |
| 전용 정책 구분 | 공용 함수와 새 월드의 규칙 구별 | 현무암은 상주 레코드로 두고 억새는 셀에서 복원했다. 암반 간격·노출·지피 분포와 그림자 경계를 새로 정의할 항목으로 분리했다. |
| 배치 실험 | 음수 셀과 방문 순서 변경에 대한 재현 | 네 후보의 방문 순서를 뒤집어도 위치가 일치했다. 같은 셀의 두 후보와 변경된 시드에서는 위치가 달랐다. |
| 전송 실험 | 무변경·일부 변경·저장소 교체 및 단위 확인 | 64바이트의 네 슬롯에서 같은 입력은 0바이트, 회전과 원복은 각각 오프셋 48바이트에서 16바이트였다. 복사 결과를 전체 배열과 대조하고 세대 변경 때 비교 기준을 비웠다. |
| 품질과 비용 | 밀도와 픽셀을 보존하고 떨림·피복·비용과 근거 구분 | 무풍 상태에서도 제출을 유지하고 피복·공간 대비·밝기 차이를 함께 보는 절차를 제시했다. 보관된 정점과 시간축 검산도 직접 실행했다. |

**막힌 지점과 후속 조치.** 기본 Node 22.16.0의 `import.meta.resolve`로 공개 패키지를 찾을 때 `ERR_MODULE_NOT_FOUND`가 발생했다. 에이전트는 가이드의 `node --import tsx`로 해결했다. 이후 스킬의 ‘막힐 때’에 소스 경로 매핑과 CLI 색인의 차이를 명시하고 회전 실험을 추가했다. 보완 후 자동 시험을 다시 수행했다. 에이전트 평가는 최초 1회다.

회전 실험은 네 슬롯과 두 반평면을 이용했다. 실제 D21의 가시성 목록이나 GPU 대역폭 측정으로 일반화할 수 없다. 화산섬 전체의 제작·실기 성능도 이 평가 범위에 없다.

## CLI와 실행 근거의 대조

기존 로컬 색인에서 `VAST WILDERNESS` 검색과 `meadow` 상세 조회로 장면에 도달하지 못했다. 공개 네임스페이스 함수도 당시 로컬 색인에 누락돼 있었다. 현재 소스로 재생성해 공개 심벌을 확인한 뒤, 기존 가이드 메타데이터와 예제 카탈로그로 장면을 연결했다.

[검색 검사](../../../tests/everlight-skill.test.mjs)의 영어 검색어 8개는 각각 의도한 절을 첫 결과로 반환했다. 자동 회귀 허용 범위는 상위 3개다. 새 스킬 메모 9편으로 총 22편이 됐다. 4개 목차를 포함한 수다. 영어 검색을 우선하고 본문은 한국어를 유지했다. 검색어를 자동으로 번역하는 기능은 추가하지 않았다.

[기록 검사](../../../examples/rendering/meadow/checks.ts)와 [CLI 대조 시험](../../../tests/api-example-wilderness.test.ts)에서 WGSL 11건과 GLSL 2건이 일치했다. 다음 수치는 3840×2160, 시드 15807, 바람 1, 햇빛 켜짐, 시각 0초와 1/60초의 기록이다. `preload=false`이며 `cellBytes`는 이름이 `Cells`로 끝나는 버퍼만 센다.

| 변형 | 시점과 거리 | 후보 수 변화 | 두 프레임의 셀 쓰기 바이트 |
|---|---|---:|---:|
| `base` | 초원 ×1 | 364,274 유지 | 128,880 → 0 |
| `default` | 초원 ×2 | 629,490 유지 | 145,456 → 0 |
| `extreme` | 초원 ×8 | 5,364,722 유지 | 441,408 → 0 |
| `forest` | 숲길 ×2 | 637,787 유지 | 188,832 → 0 |
| `flight` | 고속 이동 ×2 | 189,821 → 189,490 | 112,448 → 105,568 |

첫 세 행에서 개별 풀잎과 이삭의 최대 거리만 바뀐다. 고속 이동에서는 부분 쓰기여도 처음과 비슷한 양을 올렸다. 회전이나 이동이 잦은 장면에서 비교 비용과 실제 쓰기 양을 함께 측정해야 하는 이유다.

별도로 [브라우저 대조](../../../tests/everlight-wilderness-browser.mjs)를 Chrome과 Apple M1 Max에서 실행했다. WebGPU와 WebGL 2 각각 FHD 초원·숲길·나뭇잎과 4K ×8을 검사했다. 8개 조합에서 실제 캔버스 크기를 확인했고, 수목 101,023개와 시점별 후보·근접 잎 수가 CLI의 동일 시점 선택 결과와 일치했다. FHD 검사는 해상도와 독립적인 CPU 선별 결과만 4K 기록과 비교한다. 정적 자산이 들어가는 브라우저 경로에서도 동작했지만 새 픽셀 비교와 FPS 측정은 수행하지 않았다. [기존 04 측정](../graphics/v3/wilderness-persistent.ko.md#final-timings)에서도 모든 조건의 4K 60 FPS는 달성하지 못했다.

## 재현

저장소 루트, Node 24.18.0에서 실행했다. 일반 색인에는 관측값이 없으므로 검사 자료를 포함한 색인을 마지막에 만든다. 아래 명령은 현재 작업의 출력 위치를 재사용한다. 기존 결과를 보존해야 하면 별도 체크아웃을 사용한다.

```sh
npm run build:core
node_modules/.bin/tsc --noEmit -p examples/rendering
node --import tsx scripts/check-api-examples.mjs --output artifacts/example-checks/checks.json
node --import tsx packages/capability/src/main.ts --checks artifacts/example-checks/checks.json --output dist/core/api.json
node --import tsx packages/cli/src/main.ts find guide 'large scale instancing' --limit 3
node --import tsx packages/cli/src/main.ts describe guide 'rendering/wilderness#residency' --json --read-only
node --import tsx packages/cli/src/main.ts describe api 'farSurface.white,farSpace.changedWords,createRenderer' --read-only
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/host#farSpace.changedWords' --read-only
node --import tsx packages/cli/src/main.ts describe example vast-wilderness@default,vast-wilderness@extreme --json --read-only | node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/host#farSpace.changedWords'
```

예제 33건의 실행 근거가 모두 일치했다. D21 검사 13건을 포함한다. 최종 스킬·API·CLI·근거 시험 38건, 카탈로그 5건, D21 기존 시험 57건이 통과했다. 해안 예제의 호출이 89행에서 90행으로 이동한 뒤 실패한 기존 검사는 CLI가 반환한 파일·행·열에서 실제 호출을 읽도록 보강했다.

```sh
EVERLIGHT_API_INDEX="$PWD/dist/core/api.json" \
EVERLIGHT_CHECKED_INDEX="$PWD/dist/core/api.json" \
EVERLIGHT_CHECKS="$PWD/artifacts/example-checks/checks.json" \
node --import tsx --test --test-concurrency=2 tests/everlight-skill*.test.* tests/api-example-*.test.ts packages/cli/tests/example.test.ts packages/capability/tests/{evidence,api}.test.ts
node --import tsx --test packages/capability/tests/catalog.test.ts
node --import tsx --test examples/rendering/meadow/*.test.ts
```

실기 검사는 별도로 실행한다. Chrome에 두 그래픽 API가 필요하다. 테스트는 로컬 빌드만 읽고 소프트웨어 렌더러를 거부한다.

```sh
out="$(mktemp -d)"
npm run build:graphics -- --outDir "$out/graphics"
WILDERNESS_BUILD="$out/graphics" WILDERNESS_RESULTS="$out/results" node tests/everlight-wilderness-browser.mjs
```
