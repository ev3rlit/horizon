# Virtualized Representation · 03 Ultra 구현과 검증

[04 Copperbend 숲 실험](copperbend.ko.md) · [풀밭과 근접 수목](meadow.ko.md) · [최종 설계](proposal.ko.md) · [설계 당시의 소스 분석](review.ko.md) · [실행 계약](runtime.ko.md) · [R0~R15 판정표](acceptance.ko.md) · [변경 전 원문](original.ko.txt)

**2026-12-31 · 기준 커밋 `3d8fe0cf`.** P0, P1, P1-S, P2, P3, P4를 한 워크트리에서 통합했다. 기존 호출만 사용하는 게임은 원래 렌더 경로를 계속 쓴다. 새 경로는 관측을 고정하고 필요한 출력과 오차, 허용 자원을 선언한 소비자가 선택한다. **자동 비용 전환은 기본으로 꺼져 있다.** 같은 품질에서 더 빠른지는 04의 별도 판정 사항이다.

## 첫 호출

공개 진입점은 [`everlight-engine/observation`](../../../packages/engine/src/observation/index.ts)과 [`@everlight/rendering/representation`](../../../packages/rendering/src/representation/index.ts)이다. 아래 질의는 화면을 열지 않고 복셀의 소광계수와 광선만 읽는다. 광선을 바꾸면 같은 프로그램에 다른 관측을 준다.

```ts
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'

const program = representation.compile(
  {
    version: 1,
    subject: 'grove',
    offers: [
      { id: 'through', from: ['fog', 'sun'], use: 'voxel.integrate@1', options: {} },
    ],
    demands: [{ id: 'shade', requires: ['transmission'], maxLagTicks: 0 }],
  },
  { fog: { provides: ['density'] }, sun: { provides: ['ray'] } },
  representation.standard,
)
const grant = observation.authorize({
  id: 'survey', scope: 'orchard', generation: 1, fields: ['fog', 'sun'], span: [0, 3],
})
const pinned = observation.pin({
  source: 'live', scope: 'orchard', generation: 1, revision: 42, at: 1, committedThrough: 1,
  values: {
    fog: { origin: [0, 0, -2], size: [1, 1, 2], cellM: 1, density: [Math.LN2, Math.LN2] },
    sun: { origin: [0.5, 0.5, 0], direction: [0, 0, -1] },
  },
}, grant)
if (!pinned.ok) throw Error(pinned.error.code)
try {
  const reply = representation.query(program, pinned.value,
    [{ id: 'plot', demand: 'shade', routes: [{ offer: 'through' }] }],
    { deviceBytes: 0 })
  if (reply.decision.current) console.log(reply.value('plot'))
} finally {
  pinned.value.release()
}
```

예상 투과율은 `exp(−2 ln 2) = 0.25`다. 미측정 셀을 관통하면 이 값을 제공할 수 없다. [광선에 따른 세 가지 질의](../../../packages/rendering/tests/representation-stream.test.ts)는 같은 입력으로 원본 점 ID, 메시의 교차 거리, 복셀 투과를 독립적으로 구한다.

## 데이터가 장치에 이르는 순서

1. **P0 · 선언을 한 번 컴파일한다.** [`compile`](../../../packages/rendering/src/representation/contract.ts)은 기존 `library`와 `defineCall`에 버전별 호출을 등록한다. JSON과 함수로 만든 데이터는 같은 검사를 거친다. 공급자 설명, 소실된 채널, 출처와 도달 가능한 필드 목록을 보존한다. `affected(fields)`로 영향을 받는 출력을 찾는다. 외부 연산은 `provider(options, describe, evaluate)`로 등록한다. 평가 함수는 동기·순수 연산이고 I/O는 외부 포트가 맡는다.
2. **P0·P4 · 가능한 결과를 좁힌다.** [`observation.match`](../../../packages/engine/src/observation/match.ts)가 요구 채널, 측도·기저·방향·대역, 지연, 상한과 추정치를 구분한다. [`plan`](../../../packages/rendering/src/representation/planner.ts)은 읽기 권한과 판을 검사하고 `spaceProjection`으로 해당 화면의 오차를 계산한다. `current`는 지금 가능한 조합, `desired`는 준비까지 고려한 조합이다. `needs`의 이유는 품질 복구 또는 비용 절감이다. `query`는 선택된 출력의 선행 연산만 평가한다.
3. **P1·P2 · 데이터가 없는 동안 게시를 보류한다.** [`archive.pack`](../../../packages/rendering/src/representation/archive.ts)의 `entry`를 고정한 관측에 넣고, [`stream`](../../../packages/rendering/src/representation/stream.ts)에 필드별 장치·복호화 크기와 읽기 함수를 준다. `query(seq, requests, budget)` 또는 `prepare` 뒤 `await load(decision)`을 호출한다. 중복 요청은 합치고 크기·다이제스트·형식·측정 조건을 검사한다. 새 자료는 다음 순번부터 보인다. `replace`, `evict`, 권한 철회, 닫기 뒤 옛 결과는 무효다. 머물러 있는 호스트 자료와 장치의 완료 증거를 구별한다.
4. **P1 · 전송을 독립적으로 예약한다.** [`createBufferResidency`](../../../packages/rendering/src/representation/residency.ts)가 기존 `observation.pagePool`과 장치를 잇는다. `reserve` 후 `begin → advance → flush`를 반복한다. 전부 완료된 다음 경계에서 `publish`하고, 제출 시 `submit`이 발급한 증거로 `complete`한다. `release` 후에도 미완료 독자가 있으면 슬롯을 회수하지 않는다. `published`는 관측 객체·출력 필드·임대와 실제 슬롯을 검사한다. 기존 원경의 [초기 자료](../../../packages/rendering/src/far/draw.ts)와 [직접 쓰기](../../../packages/rendering/src/host/uploads.ts)도 한도에 합산한다.
5. **P3 · 소비자별로 한 번만 확정한다.** [`open`](../../../packages/rendering/src/representation/session.ts)에 `publish`한 뒤 `prepare`가 반환한 `selection`을 [표시 그룹](../../../packages/rendering/src/integration/group.ts)이나 [`openPresentation`](../../../packages/rendering/src/integration/presentation.ts)에 넘긴다. `displayHost()`가 그 뷰에 선택된 값을 공급한다. 제출에 성공한 뷰만 `previous`를 갱신한다. 실패한 B의 재시도는 이미 수락한 A의 이력을 전진시키지 않는다. 표시를 생략해도 벌목 사건과 물리 결과를 그대로 재생할 수 있다.
6. **P4 · 실제 측정을 다음 선택에 쓴다.** `measure(viewId, { profile, setupMs })`는 수락한 제출 번호, 장치 세대, 계획, 판과 일치하는 GPU 시간 및 CPU 구간을 묶는다. 뒤늦은 결과에는 원래 `cpu: { submission, ms }`를 줄 수 있다. 누락된 시간에는 값을 내지 않는다. 비용은 뷰 전체 구간이다. 같은 품질·프로필에서 비교한 `measurement`만 해당 경로에 다시 제공한다. 공유 패스의 한계 시간과 준비 비용은 호스트가 별도로 측정해야 한다.

## 표현별 지원 경계

| 대상 | 단독 생성·화면 없는 소비 | WebGPU·WebGL 2의 표시 역할 |
| --- | --- | --- |
| Mesh | 기존 메시 코덱으로 페이지를 소유한다. `mesh.brick@1`과 `mesh.intersect@1`은 BRK1의 원본 삼각형과 면 번호를 유지한다. | 기존 `geometry`와 `far`를 유지한다. 불투명 메시와 점 표면은 같은 깊이 연쇄를 쓴다. |
| [Voxel](../../../packages/rendering/src/representation/voxel.ts) | 점유·빈 셀·미측정·미도착을 구분한다. 소광계수가 있을 때 `voxel.integrate@1`이 광선이 통과한 길이를 적분한다. | `voxel.display@1`과 `densityVolume()`이 불투명 표면까지만 한 격자를 적분한다. 격자 세 축 크기의 합은 최대 4,096이고 방사휘도는 구간에서 일정하다. 미측정 셀을 포함한 표시 격자는 거절한다. |
| [Point Cloud](../../../packages/rendering/src/representation/points.ts) | 원본 블록, 양자화, 계층 절단과 `points.select@1`을 제공한다. `points` 모드의 선택 반경과 `surfels` 모드의 접평면·반지름을 구분한다. | `points.display@1`과 `sampledGeometry({ identify: true })`가 깊이·표면 속성과 ID 토큰을 출력한다. `sampleIds(frame)`로 같은 표시 집합의 ID를 찾는다. 법선·접선·두 반지름이 없으면 표면 복원을 거절한다. |
| [Statistical Representation](../../../packages/rendering/src/representation/statistics.ts) | `statistics.estimate@1`은 면적 표본으로 직접 생성한다. 피복 질량, 선형색 적분, 기울기 모멘트를 보관한다. `tree/update`는 수정한 잎과 조상만 다시 계산한다. | `surface.filter@1`은 점 표면에서 명시한 채널만 쓴다. 피복은 해시 표본으로, 기울기는 평균과 등방성 분산으로 반영한다. 통계 단독 피복 질의에 메시·카메라·GPU는 필요 없다. |

[공간 통계](../../../packages/rendering/src/representation/domains/spatial.ts)는 64×64 창, 여섯 옥타브와 네 방향의 스펙트럼 및 1·2·4·8칸의 상관을 비교한다. 서로 다른 창을 자식 평균으로 재구성하지 않는다. `statistics.joint`는 공동 광선 순서를 검사한다. `statistics.over`는 서로 겹치지 않는 순서 있는 구간에서만 앞쪽 투과를 뒷빛에 곱한다. `display.volume@1`의 장치 구현은 한 광학층까지다.

[`replace`와 `augment`](../../../packages/rendering/src/representation/composition.ts)는 원본 ID 집합을 정확히 한 번 덮는 교체와 속성별 쓰기 권한을 구분한다. 경계 연결과 재질 호환성의 증명은 공급자가 제공한다. `replace`가 임의의 삼각형을 분석해 균열을 판정하지는 않는다. [실제 GPU 입력](../../../packages/rendering/tests/gpu/representation.entry.ts)은 `scan`, `fog`, `moments` 세 페이지를 읽은 뒤 점 표면에 색을 보강하고 밀도 구간을 합성한다. 준비 전에는 표시 선택이 없고 두 번째 경계에서 `composite`가 수락된다.

## 비용과 실패 처리

- 모든 필수 소비자의 대안을 함께 평가한다. 동일 ID의 페이지에 서로 다른 크기나 준비 상태를 주면 거절한다. 대안별 작업 공간, 직접 업로드, 공유 페이지 합집합, 현재·교체 중 동시 점유를 구분한다. 장치·호스트·읽기·전송 바이트와 CPU·GPU 상한은 각각 적용한다. `stream`에 주는 복호화·패킹 크기는 호스트의 사전 추정이다. 실제 장치 쓰기 한도는 별도로 강제한다.
- 작은 묶음에서는 가능한 조합을 모두 비교한다. 큰 묶음은 검색 한도(기본 256, 최소 81)에 닿으면 `truncated`가 남는다. 안전한 조합을 얻지 못한 경우 `searchLimit`과 `unsatisfied`를 구별한다. 검색 한도 이후의 전역 최적성은 보장하지 않는다.
- `automatic: true`, 같은 `profile`의 계측값, 명시한 병목과 예상 유지 기간을 이용한다. 현재 조합을 바꾸려면 절감액의 합이 준비 비용을 **초과**해야 한다. 측정이 없거나 자동 전환을 끄면 유효한 직전 선택과 선언 순서를 우선한다. 품질 복구는 이익 계산보다 우선한다. 요청은 기한이 빠른 순, 오래 대기한 순, 안정 ID 순으로 정렬한다.
- `ready`는 해당 질의의 요구를 충족했다는 뜻이다. 전송 중인 장치 페이지, 표시 제출과 GPU 완료는 각각 독립된 증거를 요구한다. `waiting`에서 `value`를 호출하면 오류가 난다. 실제로 광선이 빗나가 반환한 `null`과 구별한다. 부분 제출과 장치 손실에는 기존 표시 그룹의 재시도·폐기 규칙을 적용한다.

## 03 검증 기록

Node.js 24.18.0을 사용했다. 신규 CPU·기록 장치 시험 **73/73**, 렌더링 패키지 전체와 Valley·관측·시계·합성 관련 회귀 **1,200/1,200**을 통과했다. 73개가 1,200개에 포함된다. Chrome 실장치 시험은 이와 별도다. 표의 항목은 실제로 확인한 범위다. 각 제안의 모든 부가 조건을 입증했다는 의미로 확대하지 않는다.

| 단계 | 검증한 반례 | 증거 |
| --- | --- | --- |
| P0 · R0~R2 | JSON 왕복, 순환·버전·출처 오류, 소실 ID 요구, 추정과 확정 구간 구분. 1 px에서 FHD 대리와 4K 원본, 0.75 px에서 원본 선택. 직교·배율·근평면 교차도 분리했다. | [선언](../../../packages/rendering/tests/representation-contract.test.ts) · [투영](../../../packages/rendering/tests/representation-planner.test.ts) |
| P1 · R3~R4 | 9 B를 물리 12 B에 4 B씩 세 번 전송한 다음 게시한다. 8 B일 때 쓰기 전에 실패한다. 독자 취소·회수, 다중 월드, 장치 소실, 지연 완료 및 불명 슬롯을 검사했다. 메시·BRK1 첫 전송 중에는 그리지 않았다. | [임대](../../../packages/rendering/tests/representation-residency.test.ts) · [원경](../../../packages/rendering/tests/representation-residency-far.test.ts) |
| P1 · R5 | 독립 복셀에 대해 512개 광선의 셀별 구간을 전수 적분해 DDA와 비교했다. 미측정과 빈 셀, 내부 광선과 모서리 통과를 구별했다. | [복셀](../../../packages/rendering/tests/representation-domains-voxel.test.ts) |
| P1-S · R6 | 피복 0.25, 기울기 평균 1.5와 분산 0.75, 면적 0, 불일치 측도와 타일 경계의 상관을 검사했다. 편집에 무관한 잎은 보존했다. | [기초 통계](../../../packages/rendering/tests/representation-domains-statistics.test.ts) · [공간 통계](../../../packages/rendering/tests/representation-domains-spatial.test.ts) |
| P2 · R7~R8 | 점 ID·양자화·앞뒤 층·구멍·접평면을 판별했다. 네 형식의 개별 읽기·퇴거·재생성, 외부 공급자, 중복 요청, 복사본 변조와 구판 도착을 시험했다. | [점 블록](../../../packages/rendering/tests/representation-domains-points.test.ts) · [독립 페이지](../../../packages/rendering/tests/representation-archive.test.ts) · [지연 구체화](../../../packages/rendering/tests/representation-stream.test.ts) |
| P3 · R1·R9~R12 | L·R·X의 여섯 도착 순서, 중복 기여, 순서를 뒤집은 광학 합성, 유효 광선과 빗나간 광선을 비교했다. 벌목 전후 물리 충돌과 사건을 0·1·2뷰에서 비교하고 A 수락 뒤 B만 재시도했다. | [표시·편집·물리](../../../packages/rendering/tests/representation-session.test.ts) · [공동 광선](../../../packages/rendering/tests/representation-domains-statistics.test.ts) |
| P3 · R13 | 누락된 표면 기저·미측정 셀·한도 초과를 쓰기 전에 거절했다. Naga에서 `sampled.surface`, `identify`, `integrate`, `transfer`, `reactive`의 연결된 WGSL 5개를 검증했다. | [기록 장치](../../../packages/rendering/tests/representation-device.test.ts) · [Chrome 픽셀 판정](../../../packages/rendering/tests/gpu/representation.test.ts) |
| P4 · R14~R15 | 회당 0.2 ms 절감과 준비 3 ms의 예에서 15회는 유지하고 16회는 전환한다. 네 부분 세 대안의 81개 조합을 별도로 열거해 9개 용량에서 최적 비용과 일치했다. 공유 비용·기한·검색 중단과 측정 누락도 확인했다. | [공동 선택](../../../packages/rendering/tests/representation-planner.test.ts) · [제출과 시간의 대응](../../../packages/rendering/tests/representation-session.test.ts) |

**실장치 판독.** Chrome WebGPU와 WebGL 2가 모두 통과했다. 65×65에서 중심점·구멍·뒷면·경사진 면·32 km 좌표와 2 m 서펠, 2.5 m 메시, 4 m 점의 앞뒤 관계를 검사했다. 지터를 포함한 광선의 깊이와 투과율 0.25·0.5·1은 허용 오차 `10⁻⁵`로 판정했다. 색·거칠기의 저장 오차는 따로 허용했다. 동일한 자료의 반복 표시에서는 점과 밀도 전송이 각각 0 B였다. 준비한 통계에서 색만 적용한 경우 피복과 깊이는 바뀌지 않았다.

**[Valley A0](../../../packages/rendering/tests/representation-residency-valley.test.ts) 전송 기록.** 1,920×1,080 전체 지형에서 회당 한도는 16 MiB였다. 다음은 기록 장치에서 청구한 바이트다. 실제 GPU 시간 측정과 구분한다.

| 경로 | 1회 | 2회 | 3회 | 4회 | 5회 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 연산 셰이더 사용 | 16,777,216 | 16,777,216 | 16,777,216 | 12,328,192 | 604,440 |
| GL 저장 테이블 | 16,777,216 | 16,777,216 | 16,777,216 | 12,246,848 | 639,504 |

양쪽 모두 처음 네 번은 제출 0회, 다섯 번째에 첫 화면을 수락했다. GL 마지막 청구에는 물리 복사·패딩 1,048 B가 포함된다. 두 경로 모두 `overLimit` 노드가 **2,864개** 남았다. 전송 한도를 지킨 결과만 확인했다. 이 입력의 시각 품질이나 처리 시간은 합격으로 판정하지 않는다.

## 재현과 남은 판정

새 워크트리의 시작점은 `3d8fe0cf78ffa7783ea442376898cf6b1710d079`다. 첨부 원문은 바이트 단위로 대조했다. 원 작업 폴더에서 설계 문서와 최신 헌법·작업 규칙을 옮겼다. 당시 작업 중이던 조명 캐시 구현과 다른 피처의 미커밋 변경은 기준에 포함하지 않았다. 따라서 그 캐시와의 상호 퇴거·일정 제어는 여기서 검증한 범위 밖이다.

Node.js 24와 저장소 안에 설치된 의존성을 사용한다. API 예제 검사가 의존성 파일의 실제 경로를 확인하므로 다른 체크아웃을 가리키는 `node_modules` 심볼릭 링크를 사용하면 경로 검사에서 실패한다. 다음 명령은 저장소 루트에서 실행한다.

```sh
npm run build
npm --prefix packages/rendering run check
npm --prefix packages/cli run build
npm run package:core
node --import tsx --test --test-concurrency=2 packages/rendering/tests/representation-*.test.ts
node --import tsx --test --test-concurrency=3 packages/rendering/tests/*.test.ts examples/rendering/valley/*.test.ts tests/cinematic/{observe,observe-fence}.test.ts tests/{execution-clock,progressive,modeling-distance-volume,operation,composition-controller,composition-controller-review}.test.ts
node --import tsx --test packages/rendering/tests/gpu/representation.test.ts
```

- **빌드와 형식.** 루트·렌더링 타입 검사, 코어·CLI 빌드와 패키징, 변경한 TypeScript 파일의 Prettier 검사, `git diff --check`를 통과했다. 예제의 출력 근거와 함수 인덱스도 생성했다. 기존 `@everlight/compose#aggregation`의 인덱스 제외 경고와 `tsconfig.json`의 기존 렌더링 별칭 중복 경고가 있다.
- **저장소 루트 회귀.** `npm test`의 대상 파일을 Node 24에서 두 묶음으로 실행했다. API 예제 네 파일과 `everlight-skill-brief`, `docs`에는 새로 생성한 `EVERLIGHT_CHECKS`와 `EVERLIGHT_CHECKED_INDEX`를 제공했다. 두 묶음은 각각 5,296/5,298 및 9/10으로 합계 **5,305/5,308**이다. 위 렌더링 회귀와 겹치는 파일이 있어 합산하지 않는다.
- **기준에서도 확인한 실패 3건.** [인터페이스 탐색 기록](../../../tests/interface-discovery.test.ts) 03·05의 저장된 스키마 목록에 `executionBatch`, `modelProject` 등 현재 항목이 빠져 있다. 기준 커밋의 코어와 CLI를 별도로 빌드해 동일한 두 차이를 재현했다. [문서 링크 검사](../../../tests/docs.test.ts)에서는 [기존 점진적 합성 제안](../progressive-composition/proposal.ko.md)이 기준 트리에 없는 `composition-search/proposal.ko.md`를 참조한다. 세 경우의 원본 기록과 판정 조건은 바꾸지 않았다.
- **의도한 지원 범위.** 네이티브 GPU 시험은 이 피처의 두 표시 경로를 다룬다. 전체 GPU 시험 모음이나 모든 장치의 한도 조합을 실행한 것은 아니다. 큰 버퍼를 물리적으로 나누어 전송할 수 있어도 선택된 점 레코드나 밀도 격자가 해당 셰이더의 단일 바인딩 한도를 초과하면 그 표시 경로를 거절한다. 서로 다른 뷰의 가변 원경 아틀라스는 독립적이다. 권한을 각각 확인한 불변 페이지에만 물리 슬롯을 공유한다.
- **04 Persistent.** 사용자가 지정한 [Copperbend 산림 실험](copperbend.ko.md)에서 FHD·4K, WebGPU와 WebGL 2의 전송 비용과 화면을 비교했다. `representation.instancePage`와 `instanceBuffer`는 임의 순서로 그려도 되는 인스턴스 묶음에서 달라진 범위만 전송한다.
- **04 후속 식생판.** [하강 경로와 식생 검증](meadow.ko.md)은 원경에서 사라졌던 풀의 형상, 분포와 이동 중 안정성, 근접 나무의 가지와 잎을 다룬다. 첫 판과 별도 입력이며 측정 한도는 누계한다.
- **남은 판정.** [기존 Valley의 A~D와 05 Ultra](acceptance.ko.md#measure)의 장기 비교와 기본 활성화 결정은 수행하지 않았다. 동일 화질의 비용표를 만들기 전에 Valley에서 남은 오차 초과 노드의 담당 범위와 보존 가능한 원본을 먼저 대조해야 한다.
