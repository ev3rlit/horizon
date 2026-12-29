# 04에서 다시 실행한 검증과 인수에 남은 조건

[측정 결과](../improvement.ko.md) · [재현 명령](reproduction.ko.md) · [카탈로그 기준](../development.ko.md#tests) · [기존 기준](../../development.ko.md)

이 표에서 **확인**은 해당 열에 적은 범위에만 적용한다. 새 설치, 별도 검증자의 재생, 독립 자료, 실제 사람의 표까지 필요한 05 최종 인수는 미완료다. 04의 로컬 테스트 365개와 [초기 계약](../../verification/contract.test.mts) 9개는 각각 실패·취소·건너뜀 없이 통과했다. GPU는 기존 재질과 런타임 27개, 카탈로그와 광학 4개가 통과했다. [구체 화면 소실 시험](../../../../../packages/editor/tests/material-display-loss.mjs)은 이 31개의 집계에서 분리하며 실패가 남아 있다.

## 카탈로그에서 먼저 해결할 문제

| 조건 | 확인한 범위 | 미달 또는 남은 확인 |
| --- | --- | --- |
| K17 | [원본별 대조](scorecard.tsv), [주 무늬 제거](negative.tsv), [같은 설명 80건](peer.jsonl), [5개 시드](seed-report.json)와 [1K 결과](grid-score.tsv) | **미달**이다. [1K 주파수](impact.tsv) 미달이 641개다. 128²에서 본래 주 무늬를 제거해도 통과하는 시편이 있다. 색상만으로 고유성을 인정할 수 없다. |
| K15 | [메시 판정](optics.json), [경계·전반사·피막·산란](optical-controls.json), [철망·원단](openings.json), [헤링본 배치](../../../../../examples/rendering/materials/catalog/art.test.ts) | **미달**이다. 가린 광선을 판정해도 원단의 개구율이 원본과 다르다. 실제 그림자와 광학 기준 촬영물이 더 필요하다. |
| K18 | [25종·87개 상태](optical-observations.jsonl), [시드와 해상도](seed-footprint.json), [추가 재료](../../../../../examples/rendering/materials/catalog/extra.test.ts) | 광학 상수에 실측값과 가정값이 공존한다. 두께·역광·곡면·방향 변화의 실제 오차는 남았다. |
| K13 | [두 API의 장치 대조](release.json), [계획 선택](view-planning.json), [구체 경로](large-report.json) | [시간 판정](timing.json)에서 지연과 미측정이 남았다. 선택 비용은 추정치다. 전체 직접·굽기·혼합의 독립 촬영이 필요하다. |
| K02 | [원본 내역](originals.json), [채널 예외 12건](exceptions.tsv), [석벽 평면](stone-plane.json) | 제작 치수와 물성·광학 측정의 근거를 구분한다. 실제 높이 환산·법선 부호와 촬영 불확실성 확인이 남은 건은 유사도를 통과 처리하지 않는다. |
| K03 | [원자료 계보와 격리](acceptance.test.mjs), [설치본 재실행](restart.json) | 개발 자료의 역할 교환과 중복 크롭을 거절했다. [독립 표](gates.json)에 접수한 원자료·응답은 0건이다. |

## 카탈로그의 동작과 회귀

| 조건 | 확인한 범위와 재현 근거 |
| --- | --- |
| K01 | [배정·집합 검산](../contract.test.mjs)과 [번들 재대조](bundle-check.json)에서 878개와 25개, 47개 군의 148경로와 추가 6개 군을 확인했다. 변형이 있는 키와 실행 파일 수는 분리했다. |
| K04 | [선택 설치](../../../../../examples/rendering/materials/catalog/installed.test.ts), [라이브러리](../../../../../examples/rendering/materials/catalog/library.test.ts), [시작 기록](startup.jsonl)에서 지문 충돌·의존성 실패·비선택 본문 읽기·선택 교체를 확인했다. |
| K05 | [피복 추출·기재 변경](../../verification/contract.test.mts), [펼치기와 복원](../contract.test.mjs), [닫힌 패키지 재생](../replay.jsonl)을 확인했다. |
| K06 | [기존 계약](../contract.test.mjs)의 단위 및 같은 비율 출력 교환과 [선언 해석](../../../../../packages/rendering/tests/procedural-source.test.ts)의 단위·타입 검사를 재실행했다. |
| K07 | [판과 변경 대상](../contract.test.mjs), [동시 편집과 고정 의존성](../../../../../examples/rendering/materials/catalog/library.test.ts)을 확인했다. 모든 외부 편집 도구의 동시 저장을 재현한 범위는 아니다. |
| K08 | [실패한 초안과 직전 계획](../contract.test.mjs), [초안과 편집 이력](../../../../../packages/rendering/tests/material-graph.test.ts)를 확인했다. |
| K09 | [캔버스](../../../../../packages/editor/tests/material-canvas.test.ts), [세션](../../../../../packages/editor/tests/material-catalog.test.ts), [CLI](../../../../../examples/rendering/materials/tool.test.ts)로 호출과 실제 크기를 대조했다. 실제 편집기에서 이동할 때 발생한 GPU 제출 수까지 모든 재질에 계측한 것은 아니다. |
| K10 | [안뜰의 손잡이·랜턴 선택과 복원](../../../../../examples/rendering/materials/catalog/placement.test.ts)과 [층 순서](../../../../../examples/rendering/materials/courtyard/wear.test.ts)를 확인했다. [04 브라우저 결과](walk-coats.json)에서 오른쪽만 선택해 황동으로 바꾸자 17,842픽셀이 변했다. 왼쪽과 두 손잡이 밖은 0픽셀이었고 되돌린 화면은 바이트까지 같았다. |
| K11 | [확정 틱과 수분·마모의 별도 상태](../../../../../examples/rendering/materials/catalog/placement.test.ts), [멈춤과 재개](../../../../../packages/rendering/tests/procedural-runtime-state.test.ts)를 확인했다. |
| K12 | [전역 연결·경계와 증분 무효화](../../../../../packages/rendering/tests/procedural-runtime-fields.test.ts)와 [확대 창의 중첩](windows.tsv)을 확인했다. |
| K14 | [최소 예산과 1바이트 부족](../contract.test.mjs), [페이지 교체](../../../../../packages/rendering/tests/procedural-runtime-pages.test.ts), [장치 소실과 복원](recovery.jsonl)을 검사했다. [WebGPU 계산](worker-recovery-webgpu.json)과 [WebGL 2 계산](worker-recovery-webgl2.json)은 네 맵을 복원했다. [WebGPU 표시](display-loss-webgpu.json)와 [WebGL 2 표시](display-loss-webgl2.json)는 **복구 실패**다. 그래프와 화면의 복구는 [P4](../improvement.ko.md#p4)에서 구분한다. |
| K16 | [승인된 손실·낡은 입력](../../../../../examples/rendering/materials/catalog/static-glb.test.ts), [정적 맵과 교환](../../../../../packages/editor/tests/material-exchange.test.ts)을 실행했다. 특정 정적 형식이 모든 동적 동작을 보존한다고 가정하지 않는다. |
| K19 | [채점](../../../../../packages/rendering/tests/procedural-research-quality.test.ts), [누락·투표](../../../../../packages/rendering/tests/procedural-research-benchmark.test.ts), [지문·원장 변조](acceptance.test.mjs)를 검사했다. |
| K20 | [세 프로세스에서 종료·재개](restart.json)하고 [새 설치의 실행 파일](bundle-check.json)을 모두 검산했다. 기동 중 장치 소실과 사용자 강제 종료를 동시에 발생시킨 시험은 남았다. |

## 초기 머티리얼 기능

| 조건 | 확인한 범위와 재현 근거 |
| --- | --- |
| T01·T02 | [초기 W 시편](../../verification/contract.test.mts)과 [소스 검사](../../../../../packages/rendering/tests/procedural-source.test.ts)에서 이름·호출 순서·출력·오류 경로·단위를 대조했다. |
| T03 | [도막의 재사용](../../verification/contract.test.mts), [금속과 오염](../../../../../packages/rendering/tests/material-coatings.test.ts)을 검사했다. 보정 변경 때 형상과 가림을 다시 계산하는 횟수는 모든 경로에서 측정하지 않았다. |
| T04·T10 | [513열 경사판과 이웃·끊긴 연결·퇴적](../../../../../packages/rendering/tests/procedural-runtime-fields.test.ts), [기울기·밉·표면 동작](../../../../../packages/rendering/tests/procedural-source.test.ts)을 확인했다. |
| T05 | [512~8K 대응 위치](../../../../../packages/rendering/tests/procedural-scale.test.ts)에서 굽기와 혼합 출력을 각각 직접 계산과 비교했다. 크기별 144개 위치로 대조했다. 전체 8K 맵을 메모리에 상주시킨 결과로 해석할 수 없다. |
| T06 | [초기 시편 대조](../../verification/03-comparison.json)는 기존 기록이다. 04에서는 [신규 대조군](ablation.jsonl)과 [생성 결과 재현](reproduction.json)을 따로 남겼다. |
| T07 | [배치 변경](../../../../../packages/rendering/tests/procedural-exchange.test.ts), [선택 좌표](../../../../../packages/editor/tests/material-spatial.test.ts)와 K09·K10에 적은 경로를 확인했다. |
| T08 | [재가져오기](../../../../../packages/editor/tests/material-exchange.test.ts)와 K16의 GLB 검증을 실행했다. |
| T09 | K19의 잘못된 대조군·검증 원장과 [산출 점수 검사](measurement.test.mjs)를 실행했다. |
| T11 | [등록한 필드 읽기](../../../../../packages/rendering/tests/procedural-runtime-fields.test.ts)와 [탐색 순서·예산](../../../../../packages/rendering/tests/procedural-research-search.test.ts)를 확인했다. 04의 후보 제출 누계에 관한 한계는 [변경 기록](../improvement.ko.md#budget)에 남겼다. |
| T12 | [분기별 업로드 면적](../../../../../packages/rendering/tests/procedural-runtime-fields.test.ts)을 대조했다. CPU 변경 범위와 실제 GPU 판독은 별도 시험이다. |
| T13·T14 | [제출 중 실패·상태 전환](../../../../../packages/rendering/tests/procedural-runtime-host.test.ts), [페이지 유지·퇴거·예산](../../../../../packages/rendering/tests/procedural-runtime-pages.test.ts), [화면 면적에 따른 선택](../../../../../packages/rendering/tests/material-adaptive.test.ts)을 대조했다. |
| T15 | [반복 경계와 수지](../../../../../packages/rendering/tests/procedural-runtime-state.test.ts)를 확인했다. |
| T16 | [광학층 상태](../../../../../packages/rendering/tests/procedural-runtime-state.test.ts)와 [광량 대조](optical-controls.json)를 실행했다. 실제 방향별 반사 띠의 오차는 K18에서 미측정이다. |
| T17 | [기존 10종의 편집과 재생](../../../../../examples/rendering/materials/tool.test.ts)을 각각 실행했다. 정식 비용·독립 시편 기준은 [04와 05 계획](gates.json)으로 관리한다. |


## 빌드와 저장소 공통 검사

- 루트 `npm run build`와 에디터 프로덕션 빌드를 완료했다. API 색인은 123개 모듈의 함수 2,865개를 보고했다. 렌더링, 에디터, 렌더링 예제와 [측정 코드](tsconfig.evidence.json)의 TypeScript 검사는 통과했다.
- **공개 API 검사는 실패했다.** `npm run check:public-api`와 같은 `node --import tsx scripts/check-public-api.mjs`를 실행했다. 별도 임시 폴더에 `git archive a8c5c8fb2464cc4f5b8b782b87c970cefe299448`을 풀고 같은 의존성을 연결한 뒤 비교했다. 변경 전후 오류 출력은 각각 87행이고 바이트가 같았다. 출력의 SHA-256은 `a0f22ebc06b0bcbc134f942d26aaaac756882039191e4a813ac8cc717d303b3b`다.
- 기존 87건은 진입점 34개, animation 20개, field 9개, modeling 4개, signals 2개, time 9개, worlds 8개와 compose의 aggregation 1개다. 빌드 중에도 `@everlight/compose#aggregation` 미게시 경고가 남았다. 이번 재질 API는 [공개 목록](../../../declaration-api/public-api.json)에 반영했다.

- `node_modules/.bin/prettier --check`에서 `grid-worker.mts`, `light.mjs`, `native-source.mjs`, `reference.mjs` 네 파일의 형식 경고가 남았다. 이 파일들의 배치를 변경하면 1K 측정 당시 [관측기](observer-program.mjs)의 번들 지문까지 달라질 수 있다. 두 측정 파일의 지문은 재빌드한 결과와 같았다. 형식을 정리할 때 측정 판과 변경 판을 나누고 새 관측기의 동등성도 다시 검증해야 한다.
