# Spellimals RPG · 재사용 조사와 재현 기록

[개발 계획](development.ko.md) · [모드별 프롬프트](prompt.ko.md) · [기획 목차](README.md)

2026-12-26 · 기준 HEAD `86c6b757`, 다른 변경이 있는 작업 사본, 실행 시험은 Node.js 24.18.0. 아래 관측은 이 작업 사본에서 얻었다. 새로운 캠페인과 화면은 구현 전이다. CLI로 가이드와 API를 조회한 뒤 예제의 공개 패키지 경로와 실제 소스를 대조했다.

## 어떤 부분을 이어 쓸 수 있는가

| 다루는 문제 | 현재 동작과 근거 | RPG에서 연결할 부분 |
| --- | --- | --- |
| 여행과 한 판 | [journey.ts](../journey.ts)의 `next`가 양쪽 무리를 성장시키고 [session.ts](../session.ts)가 전투를 열 때 보상 후보도 만든다. [main.ts](../main.ts)는 결과 대기 후 `afterResult`를 호출한다 | 데모 경로는 유지한다. 캠페인은 별도 진입과 세션을 갖고 전투 실행부와 표현을 공유한다. 결과 뒤 강제 선택, 적 자동 성장, 연패 방벽은 데모에서만 동작한다 |
| 동료와 출전 번호 | [cards.ts](../cards.ts)의 팀 명단과 [battle.ts](../battle.ts)의 `order[animal.id]`는 연속 번호를 전제한다. [species.ts](../species.ts)는 형태·번호·진영으로 종을, 이름·진영으로 털색을 정한다 | 영구 동료 ID와 종·털색을 명시한다. 전투마다 진영별 연속 번호와 양방향 대응표를 만든다. 이름 변경과 진영 전환 뒤에도 도감, 모델, 초상화, 결과가 같은 동물을 가리켜야 한다 |
| 전투 수치와 반응 | [gas.ts](../gas.ts)의 `arenaPlan`, `openWorld`가 `compileGame`, `AbilityRuntime.processor()`와 `gameplay/spells`로 판마다 실행을 만든다. [rites.ts](../rites.ts)는 차단, 회복, 반응을 담당한다 | 시작 능력치를 한 번 산출해 `enlist`로 전달한다. 짧은 효과를 영구 데이터에 적지 않는다. 카드 제시 수를 다루는 `grow`는 캠페인 레벨 계산에 쓰지 않는다 |
| 전장과 판정 | [battle.ts](../battle.ts)는 60 Hz, 35초, 전멸 또는 체력 비율 판정이다. 5라운드마다 선봉이 강해진다. 틱마다 `events`를 비운다 | [flight.ts](../flight.ts)의 이동·충돌, 시전 순서와 피해 적용은 공용이다. 배치, 상대, 행동 일정, 목표와 제한 틱을 주입한다. 매 틱 끝에 중요한 사건을 복사해야 U18에서 지난 광선을 볼 수 있다 |
| 마법 편집 | [spell.ts](../spell.ts)의 `compose`는 호환 노드, 분기 원소와 삽입 위치를 난수로 정한다. `prepare`는 부모가 먼저 오는 배열을 실행 계획으로 바꾼다 | `compatible`과 효과 적용을 공유한다. 데모는 기존 난수 소비 순서를 보존하고 RPG는 확정한 위치와 원소를 입력한다. 삭제 후 부모 인덱스를 다시 만든다. [grimoire.ts](../grimoire.ts)의 `casting` 결과를 비용 비교에도 쓴다 |
| 탐험과 관전 | [view.ts](../view.ts)의 `viewport`와 [herd.ts](../herd.ts)의 전투 그리기는 `Battle`에 결합돼 있다. 동물의 관절·털, [자연물](../land.ts), [여섯 장소](../habitats.ts), [포즈](../pose.ts)는 별도 자료다 | 같은 GLB와 조명, 카메라, `troupe`의 개체 그리기를 공유하고 걷기·따라오기·휴식 상태를 공급한다. 마을을 보여 주느라 가짜 전투를 실행하지 않는다. 새 건물·인물·조사물은 추가 제작해야 한다 |
| 피드백과 접근성 | [hud.ts](../hud.ts)의 보고서는 `Journey`와 카드도 참조한다. [presentation.ts](../presentation.ts), [cast.ts](../cast.ts), [sound.ts](../sound.ts), [plates.ts](../plates.ts)는 강조, 마법, 환경음과 도감 이미지를 제공한다 | 보고서에 필요한 전투 값만 분리한다. 카드 이력은 데모에 남긴다. [기존 미술 원칙](../art/README.md)에 맞춰 자연 도감, 위험 실루엣, 실물 방울과 소리를 쓴다. 진정·귀환·충전 예고는 새 연출이다 |
| 저장과 복원 | [session.ts](../session.ts)는 기록으로 명단을 복원한 뒤 저장 틱까지 재실행한다. [restore.mjs](../restore.mjs)는 좌표, 쿨다운, 투사체까지 비교한다 | RPG는 당시의 편성·장비·합성 결과와 버전을 포함한 출전 입력을 저장한다. 틱까지 재계산하되 화면, 음향, 보고를 재발행하지 않는다. 카메라·배속은 판정을 바꾸지 않는다 |
| 실행과 포장 | [package.json](../package.json)은 `*.test.ts`를, [tsconfig.json](../tsconfig.json)은 `*.ts`를 지정한다. [준비 스크립트](../../../scripts/prepare-engine.mjs)는 예제용 엔진을 만든다. [단일 파일 빌더](../../../scripts/standalone-game.mjs)는 JS 청크 한 개와 출처를 검사한다 | 하위 폴더에 시험을 놓으면 실행·타입 검사 대상을 함께 늘리고 발견된 시험 이름을 확인한다. 데모와 RPG 진입은 같은 번들을 공유한다. 저장소에 있는 배포 HTML을 시험 출력으로 덮어쓰지 않는다 |

## Everlight 연결 지점

공개 모듈 접두어는 `everlight-engine/`이다. 아래 경로의 소스는 확인용이다. 예제에서 엔진 내부 파일이나 다른 예제의 실행 파일을 직접 가져오지 않는다.

| 공개 기능 | 권장 용도와 경계 | 대조할 원자료 |
| --- | --- | --- |
| `composition`의 `records`, `rows.rules`, `compileGame` | 여행 기록 한 벌에 수락·조사·보고·구매의 조건, 변경과 조회를 선언한다. 수첩과 명령이 같은 상태를 읽는다. 명령 성공과 디스크 기록 성공을 구분한다 | [기록과 집계 시험](../../../tests/composition-aggregation.test.ts), [인벤토리 예](../../reactive-context/inventory.ts) |
| `persistence`의 `compilePersistence`, `memoryStore`, `persistence/indexeddb`의 `indexedDBStore` | 저장 대상은 장기 여행의 Simulation이다. 현재 실행에서 복제한 후보에 명령을 적용하고, 예상 리비전과 함께 저장한다. 성공한 후보만 표시한다. 동일 리비전의 뒤늦은 쓰기는 거부한다. IndexedDB의 파일 실행·재시작 지원은 브라우저에서 별도 검증한다 | [저장 구현](../../../packages/engine/src/persistence/index.ts), [저장소 규약](../../../packages/engine/src/persistence/store.ts), [저장 가이드](../../../docs/guides/gameplay/persistence.ko.md) |
| `ui`의 `flow`, `layer`, `linkFlow` | 화면 입력, 겹침, 포커스와 뒤로 가기를 선언한다. `held`를 호스트가 실제 정지로 연결한다. 화면을 닫고 명령을 보내는 순서에 주의한다. 비동기 저장 중에는 별도 대기 상태를 두고 성공한 뒤 U05를 연다 | [흐름 구현](../../../packages/engine/src/ui/flow.ts), [소금등대의 창](../../saltwake/voyage.ts), [시간 제어](../../saltwake/main.ts), [시험](../../../tests/ui-flow.test.tsx) |
| `physics`의 `compileController`, `units`의 `quantity` | 평면의 울타리, 출입구, 물레 기둥과 이동 접촉을 판정한다. 길이 단위, 속도와 바닥 높이, 동료 추종은 게임에서 정한다. 전투 좌표와 현장 m를 구별한다 | [이동 가이드](../../../docs/guides/gameplay/physics.ko.md), [이동 시험](../../../tests/composition-controller.test.ts) |
| `game-data`, `ai`, `testing` | 지역이 늘면 `loadCatalogs`의 지원 선언 범위, 통로 조건을 다룰 `compileNavigation`의 DomainPlan 요구, `runTests`의 관측 범위를 기존 Zod·직접 이동·Node 시험과 대조한다. 중복 장부나 경로 탐색기를 만들기 전에 실제로 줄어드는 작업과 빠지는 의미를 기록한다 | [데이터 제약](../../../packages/engine/src/game-data/declaration.ts), [길 찾기](../../../packages/engine/src/ai/navigation.ts), [시험 API](../../../packages/engine/src/testing/index.ts) |

**복원 범위.** [멀티 월드 저장](../../../packages/engine/src/worlds/snapshot.ts)은 [외부 프로세서 판별](../../../packages/engine/src/worlds/processors.ts)에 걸리는 선언이나 사용자 대수에 `world.unsupported`를 반환하는 경로가 있다. 단독 GamePlan의 복원 시험으로 이 경로까지 보장할 수 없다. GAS 외에도 비행 중 투사체와 시전 큐가 예제의 지역 변수에 있다. 첫 구현은 여행의 GamePlan 저장과 전투 입력 재계산을 연결한다. 여러 월드의 동시 실행이나 엔진 변경은 선행 조건으로 두지 않는다.

## 이번에 재현한 결과

아래 명령은 저장소 루트, Node.js 24에서 실행한다. CLI 목록이 없거나 공개 API가 바뀌었으면 [조회 규칙](../../../rules/engine-usage/README.md)에 따라 갱신한다. 처음 두 예제 명령이 로컬 공개 패키지를 준비한다.

```sh
node --import tsx packages/cli/src/main.ts get guide
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get api --module composition
node --import tsx packages/cli/src/main.ts describe api records,rows.rules --module composition
node --import tsx packages/cli/src/main.ts describe api compilePersistence,memoryStore,SaveStore.write --module persistence
node --import tsx packages/cli/src/main.ts describe api linkFlow,FlowRun.back --module ui
node --import tsx packages/cli/src/main.ts describe api controller,ControllerPlan.move --module physics
npm --prefix examples/spellimals test
npm --prefix examples/spellimals run restores -- 47341 2
```

- 예제 시험 54개 통과, 실패·생략 0개. 복원 시험은 47341에서 106회 비교·48회 저장, 47342에서 90회 비교·40회 저장을 통과했다. 각각 5라운드다. 같은 작업 사본의 연속 실행과 중단 복원 비교다.
- [기존 QA](../QA.md)의 24개 시드와 브라우저·GPU 측정은 과거 기록이다. 이번 조사에서는 브라우저, 실제 입력 장치, IndexedDB, GPU 성능과 RPG 플레이를 시험하지 않았다.

### 동료 번호 반례

아래는 **기존 데모에 아직 없는 편성**을 시험하기 위해 명단의 세 번째 번호를 의도적으로 3으로 바꾼다. 기존 규칙에 맞는 첫 판의 결과는 저녁 무리 승리, 1662틱, 피해 [338, 439]였다. 셋째 번호를 바꾸면 초기 좌표가 `NaN`이 됐다. 반대로 번호를 5에서 0으로 압축한 빛 탄 사용자는 사슴에서 토끼로 바뀌었다. 두 사례 때문에 영구 개체·표현·전투 번호를 분리한다.

```sh
(
cd examples/spellimals || exit 1
node --import tsx --input-type=module <<'JS'
import { start, simulate, verdict } from './journey.ts'
import { speciesOf, coatOf } from './species.ts'
import { casting } from './grimoire.ts'
import { battle } from './battle.ts'
import { define } from './spell.ts'
const j = start(47341)
const team = j.party.dawn.units
console.log(verdict(simulate(j)))
for (const u of team) console.log(u.id, u.name, speciesOf(u, 'dawn'), coatOf(u, 'dawn'), u.skill, u.passive)
const animal = { ...team[0], id: 5, spell: define('projectile', 'light') }
console.log('deer', speciesOf(animal, 'dawn'), 'local id 0', speciesOf({...animal,id:0}, 'dawn'))
team[2] = { ...team[2], id: 3 }
const fight = battle(47341,1,j.party)
try {console.log(fight.fighters.slice(0,3).map(u=>[u.animal.id,u.x,u.z]))}
finally {fight.dispose()}
console.log('beam',casting({...team[0],spell:define('beam','wind')}).wind)
JS
)
```

첫 시드의 인절미는 `freeze / guardian`이었다. [패시브 선택](features/progression/README.md)의 `dome / mercy`는 캠페인 초기 데이터에서 명시해야 한다. 기본 바람 레이저의 충전은 52틱이었다. [방해 전파](../rites.ts)는 65틱부터 반응하므로 R1의 120틱 광선은 별도 행동 선언이 필요하다. 기존 `begin`, 차단 대기, `interrupt`가 같은 시전을 인식하는지 확인한다.

### 여행 후보와 저장 충돌

실제 패키지에서 아래 축소 사례를 실행해 `PASS 1 save.conflict sheep 1.75`를 확인했다. 중복 보고 거절, 원본 잔액 0 유지, 저장한 잔액 20 복원, 오래된 쓰기 거절, 수첩 복귀 포커스와 울타리 접촉을 검사한다. 이 예시는 저장 전후의 단일 후보를 확인한다. 실제 여행의 모든 필드나 저장 실패 후 화면 복구까지 검증하지는 않는다.

```sh
(
cd examples/spellimals || exit 1
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { compileGame, records, rows as r } from 'everlight-engine/composition'
import { compilePersistence, persistence, memoryStore } from 'everlight-engine/persistence'
import { flow, input, layer, linkFlow, on, open, screen, start } from 'everlight-engine/ui'
import { controller, space, block, stop, point, compileController } from 'everlight-engine/physics'
import { quantity } from 'everlight-engine/units'

const book = r.rules(records('Travel', 1, z.strictObject({ paid: z.boolean(), silver: z.int() })))
const plan = compileGame(book.declare({ paid: false, silver: 0 }, {
  data: {}, views: { balance: r.read('state.silver') },
  guards: { report: r.not(r.read('state.paid')) },
  commands: { report: [r.set('paid', true), r.set('silver', r.op('add', r.read('state.silver'), 20))] }
}), { processors: [book] })
const saves = compilePersistence(persistence('Travel', 1), memoryStore())
const live = plan.create()
const candidate = plan.restore(live.snapshot())
const draft = candidate.processor(book)
assert.equal(draft.command('report'), true)
assert.equal(draft.command('report'), false)
assert.equal(live.processor(book).read('balance'), 0)
assert.deepEqual(await saves.save('A', candidate, 0), { ok: true, value: 1 })
const stale = await saves.save('A', live, 0)
assert.equal(stale.error.code, 'save.conflict')
const result = await saves.resume('A', plan)
assert.equal(result.ok, true)
const { run, revision } = result.value
assert.equal(revision, 1)
assert.equal(run.processor(book).read('balance'), 20)
assert.equal(run.processor(book).command('report'), false)
for (const item of [live, candidate, run]) item.dispose()

const ui = linkFlow(flow(layer('land', { order: 0 }), layer('book', { order: 1, hold: true }),
  screen('Farm', { layer: 'land' }), screen('Roster', { layer: 'book' }), start('Farm'),
  input('Inspect'), on('Look', 'Inspect', open('Roster'))))
assert.equal(ui.send('Inspect', undefined, { focus: 'sheep' }).ok, true)
assert.equal(ui.read().held, true)
assert.equal(ui.back(), true)
assert.equal(ui.read().focus, 'sheep')
assert.equal(ui.read().held, false)

const farm = space('Farm', 'm')
const at = (x, z) => point(farm, x, z)
const path = compileController(controller('Leader', farm, quantity('m', 0.25), stop(),
  block('Fence', at(2, 0), at(2, 3))))
const move = path.move(at(1, 1), at(4, 1))
assert.equal(move.value.position.x, 1.75)
console.log('PASS', revision, stale.error.code, ui.read().focus, move.value.position.x)
JS
)
```

### 단일 HTML 빌드의 선행 수정

임시 출력 폴더에서 정식 빌드를 실행했다. 타입 검사와 Vite 묶음 생성 뒤 `assets/field-audio/NOTICE.txt`를 열 때 `ENOENT`가 발생했다. [package.json](../package.json)의 `localNotices`가 `../../assets/field-audio/NOTICE.txt`를 가리킨다. [sound.ts](../sound.ts)가 실제로 참조하는 자산의 [출처 파일](../../studio/assets/field-audio/NOTICE.txt)은 `../studio/assets/field-audio/NOTICE.txt`에 있다.

```sh
out=$(mktemp -d) && GAME_OUT="$out" npm --prefix examples/spellimals run build
```

다음 대조 실험은 소스를 바꾸지 않고 빌더에 올바른 출처 목록을 직접 넘긴다. **9,278,692바이트 단일 HTML과 별도 출처 파일 양쪽에 두 출처가 포함**됐다. 청크 크기 경고가 있었다. 정식 명령은 아직 실패 상태다. P0에서 경로를 바로잡고 정식 빌드로 재검증한다. 크기는 당시 관측값이며 합격선이 아니다.

```sh
(
  cd examples/spellimals || exit 1
  export GAME_OUT="$(mktemp -d "${TMPDIR:-/tmp}/spellimals-reuse.XXXXXXXX")"
  test -n "$GAME_OUT" || exit 1
  node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildStandalone } from '../../scripts/standalone-game.mjs'
const game = process.cwd()
const title = 'Spellimals'
const localNotices = ['art/NOTICE.txt', '../studio/assets/field-audio/NOTICE.txt']
await buildStandalone({ game, title, localNotices })
const page = await readFile(process.env.GAME_OUT + '/Spellimals.html', 'utf8')
const notices = await readFile(process.env.GAME_OUT + '/THIRD-PARTY-NOTICES.txt','utf8')
for (const name of localNotices) {
  const raw = await readFile(name, 'utf8')
  assert.ok(raw.trim() && notices.includes(raw))
  assert.ok(page.includes(raw.replaceAll('&','&amp;').replaceAll('<','&lt;')))
}
console.log('notices OK', Buffer.byteLength(page))
JS
)
```
