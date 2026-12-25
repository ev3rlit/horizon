# 네트워크와 영속성

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

누가 상태를 바꿀 수 있는지, 누가 변경을 받아야 하는지, 어떤 값을 저장할지 각각 선언한다.

[Networking](#networking) · [Persistence](#persistence)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Networking

**원안 19번 · 24개 모두 엔진 필수**. 엔진이 권한, 복제와 동기화의 의미를 정의한다. 게임이 네트워크를 사용할 때 전송 수단과 세션 기능을 선택한다. 오프라인 실행에는 연결을 만들지 않는다. [단계별 검증 계획](phases.ko.md#네트워크를-단계별로-검증하는-방법)은 초기 스키마 설계부터 다룬다.

**현재 범위** — [HTTP 범위 요청](../../src/three/virtual/residency.ts)은 에셋 페이지를 불러온다. [입력 재생](../../tests/composition-replay.test.ts)은 로컬에서 동작한다. 게임 서버와 클라이언트 간 상태 복제나 롤백은 미확인이다.

위치의 갱신 권한, 전송 주기, 보간과 양자화 정책을 컴포넌트에 선언한다. 전용 서버의 실행 계획에서는 게임 규칙에 영향을 주지 않는 렌더링·UI·오디오를 제외할 수 있어야 한다.

**첫 검증 대상은 위치 하나다.** 서버만 쓸 수 있는 위치를 만든 뒤 두 클라이언트에 복제한다. 권한 없는 쓰기는 거부하고, 한 클라이언트의 패킷을 지연시킨 뒤 보정이 끝나면 같은 틱의 위치를 비교한다. 캐릭터와 전투 선언이 없어도 이 검사가 가능해야 한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/network/connection` | `@engine/network` | 네트워크 기반 |
| `@engine/network/transport` | `@engine/transport` | 통신 계층 추상화 |
| `@engine/network/protocol` | `@engine/protocol` | 메시지 및 프로토콜 |
| `@engine/network/rpc` | `@engine/rpc` | 원격 호출 |
| `@engine/network/replication` | `@engine/replication` | 상태 복제 |
| `@engine/network/session` | `@engine/session` | 세션 |
| `@engine/network/lobby` | `@engine/lobby` | 로비 |
| `@engine/network/matchmaking` | `@engine/matchmaking` | 매치메이킹 |
| `@engine/network/dedicated-server` | `@engine/dedicated-server` | 전용 서버 |
| `@engine/network/simulation` | `@engine/network-simulation` | 지연, 패킷 손실 시뮬레이션 |
| `@engine/network/transport/websocket` | `@engine/websocket` | WebSocket |
| `@engine/network/transport/webtransport` | `@engine/webtransport` | WebTransport |
| `@engine/network/transport/webrtc` | `@engine/webrtc` | WebRTC |
| `@engine/network/replication/authority` | `@engine/authority` | 서버 및 클라이언트 권한 |
| `@engine/network/replication/prediction` | `@engine/prediction` | 클라이언트 예측 |
| `@engine/network/replication/reconciliation` | `@engine/reconciliation` | 서버 상태와 보정 |
| `@engine/network/replication/interpolation` | `@engine/interpolation` | 네트워크 상태 보간 |
| `@engine/network/replication/rollback` | `@engine/rollback` | 롤백 네트코드 |
| `@engine/network/replication/lockstep` | `@engine/lockstep` | 결정론적 동기화 |
| `@engine/network/replication/lag-compensation` | `@engine/lag-compensation` | 지연 보상 |
| `@engine/network/replication/interest-management` | `@engine/interest-management` | AOI 및 관심 영역 |
| `@engine/network/replication/snapshot` | `@engine/snapshot` | 상태 스냅샷 |
| `@engine/network/replication/delta` | `@engine/delta` | 변경분 전송 |
| `@engine/network/replication/compression` | `@engine/compression` | 네트워크 데이터 압축 |

```ts
const Position = component(
    schema(vector3()),

    replication(
        serverAuthoritative(),
        rate(hz(20)),
        interpolation(),
        quantization(),
    ),
);
```

## Persistence

**현재 범위** — [월드 JSON 저장과 복원](../../packages/engine/src/world.ts), [편집 초안 병합](../../examples/studio/app/drafts.ts), [입력 리플레이](../../works/expedition.replay.json)가 있다. 실행 중인 게임의 스냅샷을 저장하고 이어 하는 기능은 미확인이다.

저장 정책은 어떤 상태를 언제 기록할지, 복제 정책은 누구에게 변경을 보낼지 정한다. 아래 예시는 [인벤토리 플러그인](gameplay.ko.md#아이템-및-성장)이 두 정책을 조합하는 경우다. 인벤토리의 아이템 구조를 엔진의 저장소나 네트워크가 직접 참조하지 않는다. 저장 데이터의 버전과 이전 버전을 읽는 절차를 함께 관리한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/persistence/policy` | `@engine/persistence` | 영속성 |
| `@engine/persistence/savegame` | `@engine/savegame` | 게임 저장 및 불러오기 |
| `@engine/persistence/snapshot-store` | `@engine/snapshot-store` | 스냅샷 저장 |
| `@engine/persistence/event-store` | `@engine/event-store` | 이벤트 저장 |
| `@engine/persistence/migration` | `@engine/migration` | 데이터 및 스키마 마이그레이션 |
| `@engine/persistence/storage-adapter` | `@engine/storage-adapter` | 저장소 추상화 |
| `@engine/persistence/transaction` | `@engine/transaction` | 원자적 상태 변경 |
| `@engine/persistence/cloud-save` | `@engine/cloud-save` | 클라우드 저장 |
| `@engine/persistence/versioning` | `@engine/versioning` | 데이터 버전 관리 |
| `@engine/persistence/storage/indexeddb` | `@engine/indexeddb` | 브라우저 저장소 |
| `@engine/persistence/storage/database` | `@engine/database` | 외부 데이터베이스 연동 |

```ts
const PlayerInventory = component(
    schema(inventorySchema),

    persistence(
        saveOnChange(),
        version(2),
    ),

    replication(
        ownerOnly(),
    ),
);
```

## 검증 예시

인벤토리를 변경하고 저장한 뒤 접속을 끊었다가 복구한다. 소유자가 보는 수량이 서버와 일치하고 다른 플레이어에게 비공개 항목이 전달되지 않는지 확인한다.
