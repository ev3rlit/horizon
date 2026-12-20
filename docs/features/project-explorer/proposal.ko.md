# Everlight Editor — 데스크톱 통합 및 Project Explorer 개발 계획

## 1. 전체 개발 방향

Everlight Editor를 하나의 프로젝트를 중심으로 게임의 모든 구성 요소를 제작하고 관리할 수 있는 데스크톱 개발 환경으로 발전시킵니다.

다음 세 가지 요소를 결합합니다.

- **VS Code**의 프로젝트 탐색과 파일 관리 경험
- **Unity·Unreal Engine**의 에셋 관리와 게임 제작 경험
- **Everlight**의 선언형 합성, 무한 캔버스, 자유로운 작업 공간

기존에 구현한 공간형 에디터를 기반으로 확장합니다. 웹 브라우저와 데스크톱 앱은 동일한 에디터 구현을 공유합니다.

---

## 2. 전체 화면 구성

```text
┌─────────────────────────────────────────────────────────────┐
│ Everlight   File   Edit   View   Project   Window     ▶ Run  │
├────┬────────────────┬───────────────────────────────────────┤
│    │ PROJECT        │ World     Combat     UI     Shader  + │
│ 📁 │                ├───────────────────────────────────────┤
│    │ ▾ MyGame       │                                       │
│ ◇  │   ▾ assets     │    ┌──────────────────────────┐       │
│    │   ▸ worlds     │    │                          │       │
│ ⌕  │   ▸ gameplay   │    │       3D Viewport        │       │
│    │   ▸ materials  │    │                          │       │
│ ▦  │   ▸ shaders    │    └──────────────────────────┘       │
│    │   ▸ ui         │                                       │
│    │   ▸ packages   │    ┌───────────┐  ┌───────────┐       │
│    │   ▸ workspaces │    │ Inspector │  │ Hierarchy │       │
│ ⚙  │                │    └───────────┘  └───────────┘       │
├────┴────────────────┴───────────────────────────────────────┤
│ MyGame     main.world.yaml     Saved       WebGPU            │
└─────────────────────────────────────────────────────────────┘
```

### 2.1. Application Shell

에디터 애플리케이션 전체를 구성하는 최상위 UI입니다.

- 애플리케이션 메뉴
- Activity Bar
- Project Explorer
- 캔버스 및 탭 작업 영역
- 상태 표시줄
- 전역 명령 검색
- 게임 실행 제어

### 2.2. Activity Bar

왼쪽에 좁은 아이콘 영역을 제공하고 선택에 따라 탐색 영역의 내용을 전환합니다.

| 항목 | 역할 |
|---|---|
| Explorer | 프로젝트 파일 및 폴더 |
| Library | 기능, 에셋, 합성 선언 |
| Search | 파일명, 내용, 선언 검색 |
| Workspaces | 저장된 작업 공간 |
| Packages | 엔진 및 외부 패키지 |
| Problems | 컴파일 및 검증 오류 |
| Settings | 에디터 설정 |

Activity Bar와 탐색 영역 모두 숨길 수 있습니다.

### 2.3. Main Workspace

현재 구현된 공간형 에디터를 유지합니다.

- 무한 캔버스
- 다중 탭
- 화면 분할
- 중첩 레이아웃
- 도구 도킹
- 독립적인 선택 범위
- 다중 3D 뷰포트
- 공간 탐색과 미니맵

---

# 3. 데스크톱 애플리케이션 아키텍처

현재 Electron 기반을 활용합니다.

```mermaid
flowchart TD
    A[Electron Main Process] --> B[Window Management]
    A --> C[Project File System]
    A --> D[File Watcher]
    A --> E[OS Integration]
    A --> F[Preload API]
    F --> G[Editor Application]
    H[Browser Host] --> G
    G --> I[Project Model]
    G --> J[Workspace Model]
    G --> K[Editor Objects]
    I --> L[Engine Compiler]
    K --> M[Engine Runtime]
    L --> M
```

## 3.1. Electron Main Process

운영체제 접근이 필요한 기능을 담당합니다.

- 프로젝트 디렉토리 열기
- 파일 읽기 및 저장
- 디렉토리 생성
- 파일 이동 및 이름 변경
- 파일시스템 변경 감지
- 네이티브 파일 선택기
- 윈도우 및 모니터 관리
- OS 메뉴 및 단축키
- 애플리케이션 수명 관리

## 3.2. Editor Application

게임 제작에 필요한 UI와 도메인 상태를 담당합니다.

- 프로젝트 모델
- 문서 모델
- 작업 공간
- Explorer
- Inspector
- 선언 편집기
- Undo/Redo
- 명령 및 변경 검토
- 엔진 컴파일과 실행

## 3.3. Host Adapter

웹과 데스크톱의 환경 차이를 공통 인터페이스로 표현합니다.

```ts
interface ProjectHost {
  openProject(): Promise<Result<ProjectRoot>>

  listDirectory(
    directory: DirectoryRef
  ): Promise<Result<DirectoryEntry[]>>

  readDocument(
    document: FileRef
  ): Promise<Result<DocumentSnapshot>>

  saveDocument(
    change: DocumentWrite
  ): Promise<Result<DocumentSnapshot>>

  watchProject(
    project: ProjectRef,
    listener: ProjectEventListener
  ): Subscription
}
```

설계 후보입니다. 최종 타입은 기존 `Result`, 명령, 문서 모델의 규격과 맞춰 확정합니다.

| 기능 | Desktop Host | Browser Host |
|---|---|---|
| 프로젝트 열기 | 네이티브 디렉토리 선택 | 지원되는 디렉토리 접근 API 또는 파일 가져오기 |
| 파일 저장 | 로컬 파일시스템 | 권한이 있는 파일에 쓰기 또는 다운로드 |
| 파일 변경 감지 | 파일시스템 감시 | 브라우저 지원 범위에 따른 갱신 |
| 윈도우 관리 | Electron | 브라우저 탭 |
| 개인 설정 | 앱 데이터 디렉토리 | 브라우저 저장소 |

이 구조로 에디터 기능과 실행 환경의 의존성을 관리합니다.

---

# 4. Project 모델

현재 에디터는 하나의 월드를 중심으로 동작합니다. 앞으로는 **Project가 최상위 작업 단위**가 됩니다.

```mermaid
flowchart TD
    P[Project] --> D[Documents]
    P --> A[Assets]
    P --> K[Packages]
    P --> R[References]
    P --> W[Workspaces]
    W --> C1[Canvas A]
    W --> C2[Canvas B]
    C1 --> T1[Viewport]
    C1 --> T2[Inspector]
    C2 --> T3[Declaration Editor]
    C2 --> T4[Rule Editor]
    T1 --> D
    T2 --> D
    T3 --> D
    T4 --> D
```

## 4.1. 프로젝트 디렉토리 예시

```text
MyGame/
├── everlight.project.json
│
├── assets/
│   ├── models/
│   ├── textures/
│   ├── audio/
│   └── animations/
│
├── worlds/
│   ├── forest.world.yaml
│   └── dungeon.world.yaml
│
├── gameplay/
│   ├── player.yaml
│   ├── combat.yaml
│   └── inventory.yaml
│
├── materials/
├── shaders/
├── ui/
├── packages/
├── tests/
│
├── workspaces/
│   ├── world.editor.json
│   ├── gameplay.editor.json
│   └── rendering.editor.json
│
└── .everlight/
    ├── cache/
    └── recovery/
```

디렉토리 이름과 구조는 프로젝트 템플릿에서 권장하고, 사용자가 자유롭게 구성할 수 있도록 합니다.

## 4.2. Project Manifest

프로젝트의 정체성과 주요 진입점을 선언합니다.

```json
{
  "kind": "everlight.project",
  "version": 1,
  "id": "my-game",
  "name": "My Game",
  "entrypoints": {
    "game": "gameplay/game.yaml",
    "world": "worlds/forest.world.yaml"
  },
  "dependencies": {},
  "workspaces": [
    "workspaces/world.editor.json",
    "workspaces/gameplay.editor.json"
  ]
}
```

Project Manifest는 에디터와 CLI가 공통 스키마를 통해 읽고 검증하도록 설계합니다.

## 4.3. 프로젝트 수명 주기

| 상태 | 주요 동작 |
|---|---|
| 시작 화면 | 새 프로젝트, 최근 프로젝트 |
| 프로젝트 열기 | 루트 확인 및 Manifest 검증 |
| 초기화 | 문서와 에셋 인덱스 구성 |
| 편집 | 문서, 작업 공간, 런타임 관리 |
| 저장 | 변경된 문서를 디스크에 반영 |
| 종료 | 미저장 변경 처리 및 세션 기록 |
| 재개 | 마지막 작업 문맥 복원 |

기존 단일 월드 JSON·YAML 파일을 직접 여는 방식도 계속 지원합니다.

---

# 5. Project Explorer

Project Explorer는 애플리케이션 전체에서 사용할 수 있는 공통 탐색 기능으로 설계합니다.

## 5.1. 표시 방식

세 가지 표현 방식을 지원하는 방향이 좋겠습니다.

| 모드 | 용도 |
|---|---|
| Tree | VS Code 스타일 파일 및 디렉토리 탐색 |
| Grid | Unity의 에셋 브라우저와 같은 썸네일 탐색 |
| List | 상세 정보 및 대량 파일 관리 |

하나의 프로젝트 인덱스를 공유하고 표시 방법을 선택할 수 있습니다.

## 5.2. 파일 트리 기능

- 폴더 펼치기·접기
- 단일 및 다중 선택
- 파일·폴더 생성
- 이름 변경
- 복제
- 이동
- 삭제 및 휴지통 이동
- 경로 복사
- Finder·파일 탐색기에서 열기
- 외부 파일 가져오기
- 파일명 검색
- 확장자 및 선언 타입 필터링
- 숨김 파일 표시 설정

## 5.3. 파일 타입별 표시

| 파일 | 아이콘 및 표시 |
|---|---|
| World | 월드 |
| Material | 재질 |
| Shader | 셰이더 |
| Model | 3D 모델 |
| Texture | 이미지 썸네일 |
| Audio | 오디오 |
| Animation | 애니메이션 |
| Rule | 게임 규칙 |
| UI | 사용자 인터페이스 |
| Workspace | 작업 공간 |
| Package | 패키지 |
| TypeScript | 소스 코드 |
| YAML·JSON | 선언 데이터 |

파일 확장자와 선언 스키마를 통해 타입을 판별합니다. 예를 들어 YAML 파일 내부의 선언을 분석하면 World, Rule, Material 등의 타입을 식별할 수 있습니다.

## 5.4. 파일 상태 표시

Explorer에서 다음 상태를 즉시 확인할 수 있어야 합니다.

- 미저장 변경
- 검증 오류
- 깨진 참조
- 외부 변경
- 읽기 전용
- 파일 충돌

향후 Git 연동을 추가하면 수정, 신규, 삭제된 파일의 상태도 표시할 수 있습니다.

---

# 6. Explorer와 캔버스의 통합

이 부분이 Everlight만의 개발 경험을 만드는 핵심이라고 생각합니다.

## 6.1. 파일 열기 규칙

| 파일 종류 | 기본 편집 도구 |
|---|---|
| World | 월드 뷰포트 |
| Material | 머티리얼 에디터 |
| Shader | 셰이더 에디터 |
| Model | 3D 모델 뷰어 |
| Texture | 이미지 미리보기 |
| Audio | 오디오 에디터 |
| Animation | 애니메이션 타임라인 |
| Rule | 규칙 편집기 |
| UI | UI 편집기 |
| Workspace | 작업 공간 |
| 일반 텍스트 | 선언 또는 코드 편집기 |

현재 구현하지 않은 전문 편집기는 이후 등록합니다. 초기에는 기존 13종 도구와 파일 미리보기를 활용합니다.

## 6.2. Drag & Drop

Explorer의 항목을 놓는 위치에 따라 사용 의도를 해석합니다.

| Drop 대상 | 동작 |
|---|---|
| 캔버스 빈 공간 | 해당 파일의 편집 도구 생성 |
| 탭 영역 | 새 탭에서 열기 |
| 화면 가장자리 | 분할 화면에서 열기 |
| 3D Viewport | 호환되는 에셋 배치 |
| Inspector 속성 | 호환되는 리소스 참조 연결 |
| 다른 폴더 | 파일 이동 |

예를 들어 캐릭터 모델을 캔버스 빈 공간에 놓으면 모델 뷰어가 생성되고, 월드 뷰포트 내부에 놓으면 해당 모델을 사용하는 엔티티 선언을 생성하는 방식입니다.

실제 게임 선언의 변경은 기존 편집 명령과 검증 절차를 거칩니다.

## 6.3. Open With

하나의 선언을 여러 관점에서 열 수 있습니다.

```text
combat.yaml
 ├── Open with Rule Editor
 ├── Open with Declaration Editor
 ├── Open with Dependency Graph
 └── Open with IR Inspector
```

편집기의 사용 가능 여부는 등록된 도구와 선언 사이의 타입 호환성으로 결정합니다.

## 6.4. 편집기 등록

파일 타입과 도구의 관계도 데이터로 선언합니다.

```ts
const worldEditor = {
  id: "world-viewport",
  accepts: ["everlight.world"],
  tool: "viewport",
  presentation: {
    defaultPlacement: "canvas",
    size: [860, 560]
  }
}
```

기존 Editor Object Registry를 확장하면 새로운 패키지가 자체 선언 타입과 편집기를 등록하는 구조까지 발전시킬 수 있습니다.

---

# 7. Document Management

현재 에디터의 단일 월드 문서 관리 기능을 다중 문서로 확장합니다.

```ts
type ProjectDocument = {
  id: DocumentId
  path: ProjectPath
  kind: DocumentKind
  revision: Revision
  savedRevision: Revision
  content: unknown
  diagnostics: Diagnostic[]
}
```

## 7.1. 동일한 문서의 여러 편집기

하나의 월드를 다음처럼 동시에 열 수 있습니다.

- 3D Viewport
- JSON 선언 편집기
- YAML 선언 편집기
- 계층
- Inspector
- 실행 디버거

모든 도구는 동일한 문서 상태를 구독합니다. 카메라, 스크롤, 확대 수준 및 선택 범위는 각 도구의 작업 문맥에 따라 관리합니다.

## 7.2. 파일 식별과 참조

파일의 경로와 논리적인 문서 ID를 구분합니다.

- 실제 경로는 파일시스템에서 문서를 찾는 데 사용
- 문서 ID는 캔버스와 편집기의 연결을 유지하는 데 사용
- 선언이 가진 심볼 ID와 타입은 게임의 의미적 참조에 사용

파일 이름을 바꾸거나 폴더를 이동했을 때 기존 참조가 깨지는지 분석하고, 수정 가능한 참조는 함께 갱신할 수 있어야 합니다.

## 7.3. 저장 모델

저장은 다음 방식들을 지원합니다.

| 명령 | 동작 |
|---|---|
| Save | 현재 문서 저장 |
| Save All | 변경된 모든 문서 저장 |
| Save As | 새로운 경로에 저장 |
| Revert | 디스크에서 다시 읽기 |
| Auto Save | 사용자 설정에 따른 자동 저장 |

디스크에 저장된 버전과 메모리의 편집 버전을 추적합니다.

기존 Electron 호스트에 구현된 임시 파일 작성 및 원자적인 파일 교체 로직을 활용해 문서 저장 실패 시 이전 파일을 보존합니다.

---

# 8. 파일시스템 변경 감지

VS Code, 터미널, Git, 외부 AI 에이전트에서도 프로젝트를 변경할 수 있으므로 파일 변경 감지는 필수 기능입니다.

```mermaid
flowchart LR
    A[Local File System] --> B[File Watcher]
    B --> C[Project Event]
    C --> D[Project Index]
    C --> E[Document Store]
    D --> F[Explorer]
    E --> G[Open Editors]
    E --> H[Diagnostic Engine]
```

## 8.1. 이벤트 종류

```ts
type ProjectEvent =
  | FileCreated
  | FileChanged
  | FileRemoved
  | FileRenamed
  | DirectoryCreated
  | DirectoryRemoved
```

## 8.2. 외부 변경 처리

| 문서 상태 | 외부 변경 시 동작 |
|---|---|
| 편집기가 열려 있지 않음 | 인덱스 갱신 |
| 열려 있고 미저장 변경 없음 | 자동 다시 읽기 |
| 열려 있고 미저장 변경 있음 | 충돌 표시 및 해결 |
| 외부에서 이름 변경 | 식별 가능한 문서와 탭 갱신 |
| 외부에서 삭제 | 편집 내용 보존 및 재저장 지원 |

에디터 자체에서 저장한 파일 변경 이벤트도 구분하여 중복 컴파일과 저장 반복을 방지해야 합니다.

---

# 9. 선언형 프로젝트 관리

헌법에 따라 Explorer와 프로젝트 파일 관리 동작도 명령 데이터와 합성 연산으로 표현합니다.

```ts
const reorganizeAssets = sequence(
  createDirectory("assets/characters"),
  moveFile(
    "assets/player.glb",
    "assets/characters/player.glb"
  ),
  updateReferences(),
  validateProject()
)
```

실제 실행 전에는 파일 존재 여부, 경로 충돌, 참조 변경 범위를 분석합니다.

프로젝트 변경과 게임 선언 변경을 함께 수행하는 작업은 실패 시 어떤 효과가 확정됐는지 기록하고, 복구 가능한 작업 단위로 실행합니다.

이 연산을 다음 주체들이 공통으로 사용할 수 있게 합니다.

- Project Explorer
- 명령 팔레트
- CLI
- AI 에이전트
- 자동화 시스템
- 테스트

파일시스템에 대한 실제 효과 실행은 Host가 담당합니다.

---

# 10. Library Explorer

Project Explorer와 함께 장기적으로 매우 중요한 기능입니다.

Files는 디렉토리 구조를 보여주고, Library는 프로젝트와 설치된 패키지에서 사용할 수 있는 기능들을 의미적으로 탐색합니다.

```text
Library
├── Compositions
│   ├── Humanoid
│   ├── Soldier
│   └── EliteSoldier
├── Components
│   ├── Health
│   └── Transform
├── Rules
├── Effects
├── Signals
├── Materials
└── Assets
```

## 주요 기능

- 선언 타입별 탐색
- 입력·출력 타입 확인
- 단위 및 제약 확인
- 기능의 의존성 확인
- 현재 프로젝트 내 사용처 검색
- 호환 가능한 합성 후보 검색
- 캔버스로 드래그하여 열기 및 합성

이 기능은 엔진의 스키마와 패키지 등록 정보, 공통 IR이 갖춰지는 정도에 맞춰 확장합니다.

Everlight의 AI 또한 동일한 라이브러리 인덱스를 사용해 재사용 가능한 기능을 찾을 수 있습니다.

---

# 11. 데스크톱 윈도우 관리

## 초기 지원

프로젝트별 독립적인 애플리케이션 창을 제공합니다.

- 새 창
- 다른 프로젝트 열기
- 최근 프로젝트
- 마지막 프로젝트 복원
- 창 위치와 크기 복원
- 전체 화면

## 이후 확장

캔버스와 Editor Object를 네이티브 윈도우로 분리할 수 있도록 합니다.

```text
Monitor 1                       Monitor 2
┌──────────────────────┐        ┌──────────────────────┐
│ Explorer             │        │ Independent Player   │
│ World Viewport       │        │                      │
│ Inspector            │        │ Profiler             │
└──────────────────────┘        └──────────────────────┘
```

여러 윈도우에서 동일 문서를 수정할 경우 프로젝트 세션이 공통 문서 버전과 명령 순서를 관리하도록 설계합니다.

현재 브라우저의 다중 캔버스 기능을 먼저 Electron에서 안정적으로 실행한 후 윈도우 분리를 진행하는 것이 좋겠습니다.

---

# 12. 데이터 저장 범위

| 데이터 | 저장 위치 |
|---|---|
| 게임 선언 | 프로젝트 문서 |
| 에셋 | 프로젝트 디렉토리 |
| 패키지 의존성 | Project Manifest |
| 공유 가능한 Workspace | 프로젝트의 workspace 파일 |
| 창 위치 및 최근 프로젝트 | 개인 애플리케이션 설정 |
| Explorer 너비 및 펼친 폴더 | 개인 작업 환경 |
| 미저장 문서 복구본 | 복구 저장소 |
| 썸네일·인덱스 | 재생성 가능한 캐시 |

프로젝트 파일과 공유 가능한 작업 공간은 기존 JSON·YAML 규격, Git 및 CLI와 호환되도록 합니다.

---

# 13. 개발 단계

## Phase 1. Electron 통합

**목표 — 현재 공간형 에디터를 실제 데스크톱 애플리케이션에서 실행**

- [ ] 공간형 에디터 Electron 진입점 추가
- [ ] 개발 서버 및 Electron 실행 연결
- [ ] 프로덕션 빌드 및 패키징 통합
- [ ] 공통 Host Adapter 구현
- [ ] 네이티브 파일 열기 및 저장
- [ ] 기존 Studio 및 Player 실행 경로 유지
- [ ] 데스크톱 UI 및 GPU 검증

완료 기준은 기존 공간형 에디터의 주요 기능이 Electron에서도 동작하는 것입니다.

## Phase 2. Project Foundation

**목표 — 프로젝트 단위로 작업할 수 있는 기반 구현**

- [ ] Project Manifest 스키마
- [ ] 프로젝트 생성 및 열기
- [ ] 프로젝트 템플릿
- [ ] 시작 화면
- [ ] 최근 프로젝트 목록
- [ ] 프로젝트 루트 및 경로 모델
- [ ] 프로젝트 파일 인덱스
- [ ] 프로젝트 종료 및 전환
- [ ] CLI의 Manifest 검증

## Phase 3. Project Explorer

**목표 — 디렉토리와 파일을 에디터에서 관리**

- [ ] Application Shell
- [ ] 접이식 Activity Bar 및 탐색 영역
- [ ] 파일 트리
- [ ] 폴더 펼치기 상태 관리
- [ ] 파일 타입 판별
- [ ] 파일 검색
- [ ] 컨텍스트 메뉴
- [ ] 파일 및 폴더 작업
- [ ] 파일 변경 감지
- [ ] 대규모 트리 가상화

## Phase 4. Document & Canvas Integration

**목표 — 프로젝트 문서를 공간형 작업 환경에 연결**

- [ ] 다중 문서 저장소
- [ ] 문서별 버전 관리
- [ ] 문서별 변경 이력
- [ ] 파일 타입 기반 편집기 선택
- [ ] Open With
- [ ] Explorer와 캔버스 간 Drag & Drop
- [ ] 미저장 상태 표시
- [ ] 외부 변경 충돌 처리
- [ ] Save All
- [ ] 작업 환경 재개
- [ ] 비정상 종료 복구

초기에는 프로젝트 안의 여러 문서를 관리하면서 현재 월드 런타임을 재사용하고, 다중 월드의 동시 실행은 기존 캔버스와 런타임 수명 검증을 확장해 지원합니다.

## Phase 5. Asset & Semantic Exploration

**목표 — 게임 제작에 필요한 리소스와 선언의 의미적 탐색**

- [ ] 썸네일 및 Grid View
- [ ] 에셋 미리보기
- [ ] 모델·이미지·오디오 가져오기
- [ ] 선언 타입별 인덱스
- [ ] Library Explorer
- [ ] 파일 및 선언 참조 분석
- [ ] Rename 및 Move의 참조 갱신
- [ ] 프로젝트 검증 및 Problems View
- [ ] 호환 가능한 합성 후보 탐색

## Phase 6. Native Workspace

**목표 — 전문 데스크톱 제작 환경 완성**

- [ ] 네이티브 메뉴
- [ ] OS 단축키
- [ ] 외부 파일 Drag & Drop
- [ ] 멀티 윈도우
- [ ] 별도 창으로 캔버스 및 도구 분리
- [ ] 다중 모니터
- [ ] 윈도우 간 문서 동기화
- [ ] 독립 게임 실행 창

## Phase 7. Distribution

**목표 — 일반 사용자가 설치하고 사용할 수 있는 데스크톱 앱 배포**

- [ ] macOS 설치 패키지
- [ ] Windows 설치 프로그램
- [ ] Linux 배포 패키지
- [ ] 플랫폼별 빌드 자동화
- [ ] 앱 아이콘 및 파일 연결
- [ ] 코드 서명 및 공증
- [ ] 자동 업데이트
- [ ] 오류 보고 및 진단 파일 내보내기

---

# 14. 코드 구조 제안

기존 저장소 구조를 활용하여 다음과 같이 확장할 수 있습니다.

```text
desktop/
├── main.cjs              # 기존 Electron 진입점
├── preload.cjs           # 기존 Host Bridge 확장
├── files.cjs             # 기존 파일 I/O 재사용
├── project.cjs
├── watcher.cjs
├── windows.cjs
└── menu.cjs

packages/editor/
├── src/
│   ├── host/
│   │   ├── browser/
│   │   └── desktop/
│   │
│   ├── model/
│   │   ├── project/
│   │   ├── documents/
│   │   ├── explorer/
│   │   └── commands/
│   │
│   ├── ui/
│   │   ├── shell/
│   │   ├── explorer/
│   │   ├── library/
│   │   └── welcome/
│   │
│   └── ...
└── tests/
```

현재 구현된 Editor, Workspace, Registry, Commands, Sources 모델을 활용하고 패키지 경계는 실제 의존성과 재사용 필요성이 확인되면서 확정합니다.

---

# 15. 검증 계획

| 검증 대상 | 검증 방법 |
|---|---|
| Manifest 스키마 | 정상·잘못된 선언 테스트 |
| 파일 관리 | 임시 프로젝트 디렉토리 테스트 |
| 저장 실패 | 쓰기 실패 주입 및 기존 파일 보존 확인 |
| 파일 변경 감지 | 외부 프로세스에서 생성·수정·이동 |
| 문서 충돌 | 외부 수정과 미저장 편집의 동시 발생 |
| 문서 참조 | 이름 변경·이동 후 참조 검증 |
| Explorer | 실제 UI 조작 테스트 |
| 대량 파일 | 1,000~100,000개 파일에서 탐색 및 응답 시간 측정 |
| 캔버스 연동 | 파일 Drag & Drop 후 올바른 도구 생성 |
| 세션 복원 | 앱 종료 및 재시작 |
| 실행 환경 | Electron WebGPU·WebGL 2 |
| 패키징 | 독립 설치본 실행 |
| 기존 기능 | Editor·Studio·Player·CLI 회귀 검사 |

성능 수치는 실제 측정 이후 목표와 합격 기준을 확정합니다.

---

# 16. 첫 번째 개발 마일스톤

제가 가장 먼저 구현하고 싶은 범위는 다음과 같습니다.

> **로컬 프로젝트 폴더를 열고, Explorer에서 파일을 탐색하고, 캔버스에 편집기를 열어 수정한 후 원본 파일에 저장할 수 있는 Electron 앱.**

```text
앱 실행
   ↓
프로젝트 폴더 열기
   ↓
Project Explorer 표시
   ↓
forest.world.yaml 선택
   ↓
캔버스에 3D Viewport 열기
   ↓
Inspector에서 월드 편집
   ↓
Ctrl/Cmd + S
   ↓
프로젝트 파일에 저장
   ↓
앱 재시작 후 작업 공간 복원
```

여기까지 완성되는 시점에 실질적인 프로젝트 단위 게임 개발을 시작할 수 있습니다.

이후 에셋 브라우저, Library Explorer, 선언과 참조 탐색, 멀티 윈도우를 단계적으로 확장하는 것이 좋겠습니다.