# Everlight IR-driven Tree Shaking · 03 Ultra 통합 구현

2026-12-31 · [사용 가이드](usage.ko.md) · [통합 계약](contract.ko.md) · [04 측정과 개선](results.ko.md) · [개발 계획](development.ko.md)

**P0~P6을 구현하고 T01~T12 및 필수 회귀를 통과했다.** 배포할 선언에서 기존 컴파일러가 확인한 구현을 선택해 정적 ESM으로 연결한다. 아래 수치는 03 종료 시점의 설치 산출물과 동작이다. 이후 반복 성능 측정과 채택한 변경은 [04 결과](results.ko.md)에 구분했다.

## 재현할 판

- 출발점은 `79bac62070966f5eb81d6e6a0bcd041315edf6fd`에 당시 작업본의 변경을 포함한 원본이다. 시작 시 Git 상태 342행을 따로 기록했다. 그 판의 코드와 설치 결과를 [02 실험](design-evidence.ko.md)과 별도로 보관했다. 작업 폴더의 다른 변경은 유지했다.
- macOS에서 Node 24.18.0, TypeScript 7.0.2, esbuild 0.28.2, Zod 4.6.7, 실제 Chrome 159.0.8154.113을 사용했다. 저장소 잠금의 SHA-256은 `3e705311a056671a110d2d74cfbdc66646c0088c4eb83316f5ca8378caa12bad`다.
- 로컬 증거는 Git에서 제외된 `artifacts/tree-shaking/`에 있다. `p0/`에 변경 전 tarball 12개·잠금·상태·기존 실패 로그를 보존했다. `baseline.json`과 `consumer.json`은 각각 독립 설치 위치와 지문이다. 설치 파일 지문은 P0 `1130a9b8b9ea`, 최종 `13b4d1ce3047`로 시작한다. 새 임시 폴더에서 P0 tarball의 무결성을 검사하고 원래 잠금으로 `npm ci --offline`을 실행해 잠금·설치 지문 및 게임·계산 로그와 `P0.json`의 바이트 일치를 확인했다.
- `test-all.json`은 마지막 전체 실행의 판과 환경, `P1.json`은 공개 경로 비교, `sine.json` 등은 계획과 실제 청크를 합친 보고서다. `logs/`에 명령별 로그를 보관했다. 다른 장비에서 같은 원본을 재현하려면 `p0/`도 함께 옮기거나 `baseline --from <기존 설치 폴더>`를 사용한다. 사전 설치된 Chrome, 저장소 의존성 및 오프라인 npm 캐시가 필요하다.

```sh
node scripts/tree-shaking.mjs baseline
node scripts/tree-shaking.mjs test all
node scripts/tree-shaking.mjs test T12
node scripts/tree-shaking.mjs test all --fresh
```

마지막 명령은 패키지를 다시 만든다. 일반 실행도 설치 내용이나 패키지 소스가 바뀌면 다시 설치한다. 이번에는 [설치 도구](../../../scripts/tree-shaking-install.mjs)의 `install('consumer')`로 새 설치를 만든 뒤 `test all`을 실행했다.

## 구현과 판정

| 페이즈 | 결과 | 확인한 경계 |
| --- | --- | --- |
| P0 | 통과 | 소스·설치본의 원래 수치와 게임 로그 일치. 필수 export 누락과 넓은 경로 복귀를 검출했다. |
| P1 | 통과 | 신규 하위 경로 5개와 기존 `/predict`의 실제 설치 상태, 루트 동일 참조, 예외와 기여 파일을 확인했다. |
| P2 | 통과 | [Operation 연결](../../../packages/engine/src/operation/catalog.ts)과 [게임·계산 수집](../../../packages/engine/src/bundle/collect.ts)이 원본·정규 문서·호출 위치를 보존한다. 기존 링크 밖에서 바인딩이나 세션을 추가 실행하지 않는다. |
| P3 | 통과 | [계획](../../../packages/engine/src/bundle/plan.ts)은 전체 원본·유한 대안에서 다시 시작한다. 순환과 공유, 출처 충돌·미확인 초기화, 판·관찰·권한 변경을 검사했다. |
| P4 | 통과 | [배포 모듈](../../../packages/engine/src/bundle/emit.ts)과 [실측 어댑터](../../../scripts/tree-shaking-build.mjs)가 정적 import, 선택된 바인딩, 조건별 파일, 청크와 실행 근거를 대조한다. 12개 구현 그룹에 표준 등록 150개가 있다. |
| P5 | 통과 | 실행과 교체, 원자적 실패·복구, Live와 Progressive, 조건부 외부 패키지, 기린의 행동·바람을 연결했다. |
| P6 | 통과 | 공개 진입점 186→206, 배포 관련 경로 15개의 엄격한 타입 검사, 설치한 [CLI](../../../packages/cli/src/bundles.ts)에서 계획 함수와 공개 기능 6개 및 포함 이유를 조회했다. [가이드](usage.ko.md)의 예제를 독립 설치본에서 실행했다. |

## 인수 시험

| 시험 | 결과 | 독립 확인 |
| --- | --- | --- |
| T01 | 통과 | 직접·파이프·부분 적용·커링·복원에서 같은 정규 문서와 `math.sin@1`을 선택했다. 두 출력은 π/2에서 2와 3이다. 문자열 오류는 `inputs.t`다. |
| T02 | 통과 | 레이블 문자열은 선택을 바꾸지 않았다. 벡터를 넣은 판만 두 포트를 요구하고 t=3에서 길이 5다. 제거 뒤 보고서와 출력 SHA-256이 처음과 같다. |
| T03 | 통과 | `predict` 높이 1, 음수 `trajectory.horizon`, 실제 기여 파일은 predict와 vector뿐이다. |
| T04 | 통과 | 음의 시각·정확한 경계·오버플로·마커 역순·추적·정책 투영과 오류를 대조했다. 보행 하위 경로에 접촉과 궤적 기여가 없다. |
| T05 | 통과 | 51규칙·54단위의 마지막 규칙과 순환 경로를 포함했다. `ask(3)` 재전달 1,000 µs 뒤 `reply(7)`, 늦은 구독 1회, 별도 세션 0이다. 선언한 출력만 반환·통지된다. |
| T06 | 통과 | 비선택 버전 오류, 중첩 나눗셈의 4개 경로, 원자적 롤백, 취소·복구·정리 순서와 복원 후 난수 6→10을 대조했다. |
| T07 | 통과 | Live 16→4→16 및 새 이름 거부, Progressive의 rack 보류와 확정, 유한 배포의 마지막 정상 판·세션 유지를 확인했다. |
| T08 | 통과 | 외부 `probe.extra`를 pack·설치해 조건별 초기화 1회와 결과 8을 확인했다. 링크 시 bind 1·평가 0, 비선택 포트 열기 2·검사 2·읽기 0이다. |
| T09 | 통과 | 공개 경로 6쌍을 Chrome과 모듈 Worker로 실행하고 실제 월드 Worker에서 `Meter.n = 3`을 확인했다. 직접 참조 2→1→타입 전용 0, 공용·동적 청크, 외부화 거부, 등록 누락 `render.unknownOperator`를 확인했다. |
| T10 | 통과 | 같은 ID의 구현을 바꾸면 8→12→8이다. 같은 이름에 다른 스키마를 연결한 교체는 거부했다. 초기 규칙이 비어 있는 게임은 Box 추가 후 8 또는 원래 누락 오류를 반환했다. |
| T11 | 통과 | 8끼 459전이 중 허용 171·거부 288, 4끼 279전이 중 107·172. 접촉 전후 점프 0·1회, 화면 없이 한 번과 10·30·60 Hz에서 각 1회다. |
| T12 | 통과 | 사인 제거는 `operation.missing`, 전체 등록 재유입과 외부화는 `bundle.mismatch`였다. 잘못된 버전 및 1 µs 늦은 요청이 1,001 µs에 응답하는 대조군도 검출했다. |

[계획 시험](../../../tests/tree-shaking.test.ts) · [계산 링크](../../../tests/operation-bundle.test.ts) · [복구와 바인딩](../../../tests/tree-shaking-recovery.test.ts) · [Live·Progressive](../../../tests/tree-shaking-live.test.ts) · [배포 실행](../../../tests/tree-shaking-consumer.mjs) · [기린](../../../scripts/tree-shaking-giraffe.mjs)

## 실제 산출물

브라우저용 ES2021, 최소화, 소스맵 제외, 도달 가능한 전체 JS와 각 파일의 gzip 9 합계를 B 단위로 기록했다. 비교 방향은 각각 루트→공개 하위 경로, 동일한 통합본의 전체 등록→선택 등록이다.

| 호출 | 루트 또는 전체 JS | 하위 경로 또는 선택 JS | 루트 또는 전체 gzip | 하위 경로 또는 선택 gzip |
| --- | ---: | ---: | ---: | ---: |
| 궤적 예측 | 111,252 | 495 | 33,719 | 265 |
| 시간 반복 | 870,187 | 99,709 | 204,667 | 29,175 |
| 보행 지지 | 1,133,371 | 99,918 | 265,740 | 29,262 |
| 마커 | 1,218,091 | 100,481 | 295,653 | 29,439 |
| 의존성 추적 | 1,161,614 | 341 | 305,064 | 247 |
| 정책 투영 | 928,157 | 316 | 228,721 | 245 |
| `2 × sin(t)` | 890,113 | 544,216 | 215,537 | 124,291 |

- 보행은 P0 분모 상한을 적용해 JS 8.82%, gzip 11.01%다. 고정 사인 식은 전체 등록 대비 JS 38.86%, gzip 42.33% 감소했다. 표면·메시·곡선 구현은 0 B다. `removed`는 선택하지 않은 등록이다. 공유 파일의 다른 함수가 남는 경우를 `absentInOutput`으로 구별한다.
- 높이·레이블 → 벡터 추가 → 복원은 JS 544,261→798,413→544,261 B다. 처음과 마지막 해시는 `e911997e3042`로 시작한다. 두 직접 참조 중 하나만 남긴 배포는 지연 청크를 합해 544,931 B다.
- 기린 HTML은 176,629→175,180→176,629 B로 복원했다. 8끼의 표 1,766 B, 생성 바람 864 B, 모델 원시 694,456 B와 압축 86,532 B를 구분했다. 원본과 복원 HTML의 SHA-256은 `8cd2db75ff1881a996964d05df771d46953e6cf5ac0822ff88b314902095d274`다. 실제 Chrome 데스크톱·터치·WebGL 2, 외부 요청 0건, 잎 끝 6점의 최대 오차 약 0.000000716 m를 확인했다.

## 회귀와 제한

[계약의 필수 회귀 명령](contract.ko.md#tests)을 격리 사본에서 실행했다. 전체 회귀 후 호스트 바인딩과 출력 제한을 보강하고 새 설치본에 영향받는 통합 시험을 재실행했다. 아래 수는 서로 겹친다.

| 실행 | 결과 | 로컬 증거 |
| --- | --- | --- |
| `npm run package:core`, CLI 빌드, 모션 패키징 | 통과 | `logs/clean8.log` |
| `npm run build:motion` | 28개 격리 설치, 호출 경로 628개, 소스·설치본 각각 1,872건과 통합 36건 | `logs/motion6.log` |
| `npm run test:motion`, `npm run test:live` | 2,033/2,033, 56/56 | `logs/motionreg6.log`, `logs/livereg6.log` |
| Operation·Composition·Live·Progressive·월드 묶음 | 305/305 | `logs/allreg6.log` |
| 기린 빌드·테스트·실제 브라우저 | 31/31 및 통과 | `logs/gbuild.log`, `logs/gtest.log`, `logs/gverify.log` |
| `npm run check:public-api`, CLI 타입 검사, 편집기·시간·CLI | 206개 경로와 타입 검사 통과, 28/28 | `logs/api8.log`, `logs/cli8.log`, `logs/editor8.log` |
| `node scripts/tree-shaking.mjs test all` | 소스 103/103, 기린 31/31, 설치 세션 10/10, 설치 경로 5/5, NodeNext·Bundler `skipLibCheck: false`, Chrome·Worker·CLI 통과 | `logs/check8.log`, `test-all.json` |

P0부터 `@everlight/compose`의 `src/gameplay.ts:22`에서 TS2345, `@everlight/cinematic-production`의 `edit.d.ts`·`exchange.d.ts`에서 내부 상대 경로 TS2307 세 건을 재현했다. `tsconfig.json`의 기존 렌더링 별칭 중복 경고도 남아 있다. 이번에 바뀐 경로나 필수 의존성은 이 두 독립 패키지를 요구하지 않는다. 이 오류와 경고의 원본은 수정하지 않았다.

신뢰된 기존 컴파일과 배포 실행은 사용자 바인딩을 호출할 수 있다. 분석 과정에서는 호출을 추가하지 않는다. 선언·등록이 같아도 호스트 코드가 바뀌면 호스트가 설치 잠금이나 출처 판을 바꿔야 한다. 보고서의 지문은 내용 일치 검사다. 배포자 인증이나 임의 외부 번들에 대한 검증은 제공하지 않는다.

## 03 종료 시점의 인계

[측정 도구](../../../scripts/tree-shaking-measure.mjs)의 A 원본, B 전체, C 선택 경로에서 별도 프로세스의 시험 빌드를 확인했다. `logs/workertest.log`에 그 해시를 남겼다. 03 당시 공식 측정 누적량은 0분·0개였다. **현재 사용량은 [04 기록](results.ko.md)과 측정 장부를 확인한다.** 개별 측정이 시계 해상도에 못 미치면 묶음 결과를 따로 기록하고 개별 p95를 미검증으로 둔다.

```sh
node scripts/tree-shaking.mjs measure --round A
node scripts/tree-shaking.mjs measure --round B --attempt 1
```

[04의 비교군과 중단 조건](contract.ko.md#budget)에 따라 A의 5회 순환과 경로·기린·회귀 증거를 함께 판정한다. 미달할 때만 B를 1부터 최대 4까지 진행한다. `artifacts/tree-shaking/measure/`의 누적 기록을 유지하고 120분 또는 4개 변경안에서 멈춘다. 두 번 연속 새 통과 항목 없이 주 지표 개선이 각각 1% 미만이면 일찍 멈춘다. 결과와 미확인은 `results.ko.md`에 남긴다.
