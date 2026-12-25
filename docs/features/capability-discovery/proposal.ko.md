# Everlight — Compile-Time Capability Discovery

## 1. 프로젝트 배경

Everlight는 선언형 프로그래밍과 함수 합성을 핵심으로 하는 AI Native Engine이다.

엔진의 핵심 경쟁력은 개별 기능의 개수가 아니라, 독립적인 원자 함수들을 조합하여 다양한 기능과 동작을 표현할 수 있는 능력에 있다.

> 수천 개의 기능을 가진 엔진보다, 수천 개의 기능을 자연스럽게 만들어낼 수 있는 엔진을 지향한다.

하지만 엔진의 기능이 지속적으로 확장될수록 인간과 AI가 엔진에서 제공하는 모든 함수, 타입, 선언 구조 및 합성 가능성을 파악하는 비용도 증가한다.

AI가 새로운 기능을 구현할 때마다 전체 코드베이스를 탐색하고, 함수의 사용 방법을 추론하고, 관련 타입을 찾아가는 방식은 장기적으로 효율적이지 않다.

따라서 엔진이 제공하는 표현 능력을 구조화된 형태로 자동 추출하고, 이를 외부에서 조회할 수 있는 기반이 필요하다.

이를 Compile-Time Capability Discovery라고 정의한다.

---

## 2. 핵심 목표

### 2.1 One Thing

**Everlight가 제공하는 공개 합성 함수와 관련 타입 정보를 컴파일 타임에 자동으로 추출하여, 별도의 반복적인 유지보수 없이 기계적으로 조회할 수 있도록 한다.**

이번 마일스톤에서는 이 목표에만 집중한다.

### 2.2 해결하려는 문제

- AI가 엔진의 역량을 파악하기 위해 전체 코드베이스를 반복적으로 탐색해야 하는 문제
- 함수의 존재 여부와 정확한 사용 방법을 사전에 알기 어려운 문제
- 엔진의 실제 구현과 API 문서가 불일치할 수 있는 문제
- 기능 추가 시 AI 전용 메타데이터를 별도로 작성해야 하는 문제
- 패키지마다 공개 기능과 타입을 발견하는 방법이 달라질 수 있는 문제
- 엔진이 성장할수록 기능 탐색 비용과 AI 컨텍스트 사용량이 증가하는 문제

### 2.3 최종적으로 지향하는 개발 경험

개발자가 새로운 공개 함수를 구현한다.

```typescript
export function seconds(value: number): Duration {
  return duration(value * 1000);
}
```

기존 빌드 프로세스가 해당 함수를 자동으로 발견한다.

Capability Compiler가 함수의 이름, 소속 패키지, 입력 타입, 반환 타입 등의 정보를 추출한다.

추출된 정보는 Capability Manifest에 자동으로 반영된다.

AI와 외부 도구는 해당 Manifest를 조회하여 새로운 기능의 존재와 사용 방법을 파악한다.

개발자는 함수 구현 이외에 별도의 AI 연동 작업을 수행하지 않는다.

---

## 3. 핵심 설계 원칙

### 3.1 Single Source of Truth

엔진의 실제 소스 코드와 타입 선언을 기능 정보의 원천으로 사용한다.

다음 정보들을 별도로 중복 관리하지 않는다.

- 함수 시그니처
- 매개변수 타입
- 반환 타입
- 공개 API 목록
- 패키지별 기능 목록
- 타입 호환 관계
- 추출 가능한 IR 식별자

Capability Manifest는 원본 데이터가 아니라 소스 코드에서 파생된 생성 결과물이다.

### 3.2 Zero Additional Maintenance

새로운 공개 함수를 추가하거나 기존 함수를 수정할 때 다음 작업을 요구하지 않아야 한다.

- Capability Registry 수동 등록
- 별도 JSON 명세 수정
- AI 전용 함수 정의 작성
- MCP 도구 추가
- CLI 명령어 추가
- 합성 관계 수동 등록
- 별도 API 목록 갱신

단, 기존 소스 코드에서 자동으로 추론할 수 없는 의미 정보는 기존 JSDoc 또는 엔진의 명시적인 선언 구조를 활용할 수 있다.

### 3.3 Automatic Derivation

자동으로 도출할 수 있는 정보는 사람이 관리하지 않는다.

특히 타입 정보, 공개 심볼, 함수 시그니처, 패키지 소속, 정적으로 확인 가능한 IR 관계는 컴파일러를 통해 추출한다.

### 3.4 Deterministic Generation

동일한 소스 코드, 컴파일러 설정 및 생성기 버전으로 분석하면 동일한 Capability Manifest가 생성되어야 한다.

LLM을 Manifest 생성 과정의 필수 요소로 사용하지 않는다.

### 3.5 Non-Invasive Architecture

Capability Discovery 도입을 위해 기존 엔진의 공개 API나 함수 구현 방식을 대규모로 변경하지 않는다.

기존 구조를 분석하고 재사용하는 것을 우선한다.

### 3.6 Honest Introspection

정적으로 확인할 수 없는 정보를 추측하여 명세에 포함하지 않는다.

분석할 수 없는 정보는 unknown, unresolved 등의 상태로 명시한다.

### 3.7 Runtime Independence

Capability Compiler는 개발 및 빌드 시점에 동작하는 도구다.

TypeScript Compiler API와 관련 분석 도구가 게임 런타임의 필수 의존성으로 포함되어서는 안 된다.

### 3.8 Machine First

생성된 명세는 사람이 읽기 위한 문서보다 기계가 조회하고 분석하기 위한 구조화된 데이터를 우선한다.

사람을 위한 문서는 필요할 경우 동일한 Manifest로부터 파생한다.

---

## 4. 이번 마일스톤의 범위

### 4.1 구현 대상

| 기능 | 우선순위 |
|---|---|
| 엔진 패키지 자동 발견 | P0 |
| 공개 API 자동 발견 | P0 |
| 공개 합성 함수 식별 | P0 |
| 함수 시그니처 추출 | P0 |
| 매개변수 및 반환 타입 추출 | P0 |
| 제네릭 및 오버로드 추출 | P0 |
| 공개 타입 정보 추출 | P0 |
| 기존 JSDoc 추출 | P0 |
| Capability 고유 식별자 생성 | P0 |
| Capability Manifest 생성 | P0 |
| 기존 빌드 프로세스 연동 | P0 |
| 기본 조회 인터페이스 | P0 |
| 정적으로 확인 가능한 IR 관계 추출 | P1 |
| 타입 기반 합성 후보 조회 | P1 |
| 변경 감지 및 증분 분석 | P1 |
| Manifest 변경 비교 | P1 |

P1은 P0가 안정적으로 완성된 이후 진행한다.

### 4.2 이번 마일스톤에서 제외할 대상

- 런타임 IR 분석
- 런타임 실행 상태 분석
- MCP 서버 구현
- 에디터 연동
- 시각적 노드 자동 생성
- 벡터 데이터베이스
- 임베딩 기반 검색
- LLM 기반 의미 추론
- 자동 함수 합성 계획 생성
- 부수 효과의 완전한 정적 분석
- 병렬 실행 안전성 분석
- 그래프 데이터베이스
- 원격 Capability Registry 서비스

미래 확장을 고려하되 현재 필요하지 않은 추상화나 인프라를 선제적으로 구현하지 않는다.

---

## 5. 전체 아키텍처

```text
┌───────────────────────────────────────────┐
│          Everlight Source Code            │
│                                           │
│  Packages / Functions / Types / IR / Docs │
└─────────────────────┬─────────────────────┘
                      │
                      ▼
┌───────────────────────────────────────────┐
│           Capability Compiler             │
│                                           │
│  Package Discovery                        │
│  Public API Discovery                     │
│  Symbol Analysis                          │
│  Signature Extraction                     │
│  Type Extraction                          │
│  Documentation Extraction                 │
│  IR Relationship Extraction               │
│  Normalization                            │
│  Manifest Generation                      │
└─────────────────────┬─────────────────────┘
                      │
                      ▼
┌───────────────────────────────────────────┐
│           Capability Manifest             │
│                                           │
│  Package Index                            │
│  Capability Index                         │
│  Type Index                               │
│  IR Relationship Index                    │
└─────────────────────┬─────────────────────┘
                      │
                      ▼
┌───────────────────────────────────────────┐
│            Capability Query               │
│                                           │
│  Overview / List / Search / Describe      │
│  Accepts / Returns / IR Lookup            │
└───────────────────────────────────────────┘
```

Capability Compiler와 Capability Query는 책임을 분리한다.

Capability Compiler는 소스 코드를 분석하여 명세를 생성한다.

Capability Query는 생성된 명세를 조회한다.

기본 조회 과정에서 전체 TypeScript 소스 코드를 다시 분석하지 않는다. 정밀한 타입 호환성 검사가 필요한 경우에는 별도의 컴파일러 기반 분석 경로를 사용할 수 있다.

---

## 6. 구현 전 코드베이스 조사

구현에 앞서 반드시 현재 Everlight 코드베이스를 분석한다.

기존 설계를 무시하고 새로운 구조를 일방적으로 도입하지 않는다.

### 6.1 조사 대상

| 조사 영역 | 확인 사항 |
|---|---|
| Workspace | 모노레포 및 패키지 관리 구조 |
| Package | 패키지 발견 방식 |
| Build | 현재 빌드 파이프라인 |
| TypeScript | tsconfig, project references, module resolution |
| Public API | package exports 및 진입점 |
| Namespace | 함수의 공개 네임스페이스 구성 |
| Function | 합성 함수의 선언 방식 |
| Type | 공통 타입 및 Branded Type |
| IR | IR 노드의 정의 및 생성 방식 |
| Compiler | 기존 선언 컴파일러 구조 |
| Registry | 기존 등록 및 조회 인프라 |
| CLI | 기존 명령어 구조 |
| Test | 테스트 프레임워크 및 실행 방법 |
| Identity | 함수, 타입, IR 식별자 규칙 |

### 6.2 조사 결과에 따른 판단

다음 질문에 답할 수 있어야 한다.

1. 엔진의 공개 API 경계는 어디인가?
2. 공개 합성 함수와 일반 유틸리티 함수를 구분할 수 있는가?
3. 합성 함수가 반환하는 IR 관련 공통 타입이 존재하는가?
4. IR 생성에 공통 팩토리 함수가 사용되는가?
5. IR 종류를 식별하는 안정적인 discriminator가 존재하는가?
6. 기존 타입 시스템에서 재사용 가능한 식별자가 존재하는가?
7. 기존 컴파일러가 제공하는 메타데이터를 활용할 수 있는가?
8. 기존 CLI와 빌드 시스템에 자연스럽게 통합할 수 있는가?

기존 기능과 중복되는 구현을 최소화한다.

---

## 7. 기술 선택

### 7.1 TypeScript Compiler API

핵심 분석 기술로 TypeScript Compiler API를 사용한다.

문자열 검색이나 정규표현식 기반의 함수 분석을 핵심 구현 방식으로 사용하지 않는다.

TypeScript 컴파일러가 실제로 해석한 심볼과 타입 정보를 활용한다.

| API | 목적 |
|---|---|
| `ts.createProgram()` | 분석 프로그램 생성 |
| `program.getTypeChecker()` | 타입 검사기 획득 |
| `program.getSourceFiles()` | 소스 파일 탐색 |
| `checker.getExportsOfModule()` | 공개 Export 분석 |
| `checker.getAliasedSymbol()` | 재노출된 심볼 해석 |
| `checker.getTypeOfSymbolAtLocation()` | 심볼 타입 추출 |
| `checker.getSignaturesOfType()` | 호출 시그니처 추출 |
| `checker.getReturnTypeOfSignature()` | 반환 타입 추출 |
| `checker.getTypeArguments()` | 타입 인자 분석 |
| `checker.typeToString()` | 사람이 읽을 수 있는 타입 표현 생성 |
| `checker.isTypeAssignableTo()` | 타입 할당 가능성 분석 |
| `symbol.getDocumentationComment()` | 기존 문서 추출 |
| `symbol.getJsDocTags()` | JSDoc 태그 추출 |

실제 프로젝트에 설치된 TypeScript 버전과 공개 API 지원 여부를 확인하여 사용한다.

### 7.2 기존 컴파일러 설정 재사용

분석을 위해 별도의 임의 TypeScript 컴파일 환경을 구성하지 않는다.

기존 tsconfig, module resolution, path alias, project references 등의 설정을 가능한 한 재사용한다.

실제 빌드 환경과 분석 환경의 타입 해석 결과가 달라지지 않도록 한다.

### 7.3 저장 방식

초기 구현에서는 다음 기술만으로 충분하다.

- JSON Manifest
- 파일 시스템
- In-memory Map
- 구조화된 검색 인덱스
- TypeScript Compiler API

별도의 데이터베이스 서버를 요구하지 않는다.

---

## 8. 패키지 구조

다음은 개념적인 구조다.

실제 경로와 패키지명은 기존 Everlight 패키지 규칙을 우선한다.

```text
packages/
├── capability/
│   ├── src/
│   │   ├── schema/
│   │   │   ├── manifest.ts
│   │   │   ├── capability.ts
│   │   │   ├── signature.ts
│   │   │   ├── type.ts
│   │   │   └── diagnostic.ts
│   │   ├── query/
│   │   │   ├── overview.ts
│   │   │   ├── list.ts
│   │   │   ├── search.ts
│   │   │   └── describe.ts
│   │   └── index.ts
│   └── tests/
│
├── capability-compiler/
│   ├── src/
│   │   ├── discovery/
│   │   │   ├── workspace.ts
│   │   │   ├── package.ts
│   │   │   └── exports.ts
│   │   ├── extraction/
│   │   │   ├── symbol.ts
│   │   │   ├── signature.ts
│   │   │   ├── type.ts
│   │   │   ├── documentation.ts
│   │   │   └── ir.ts
│   │   ├── normalization/
│   │   ├── manifest/
│   │   ├── diagnostics/
│   │   ├── compiler.ts
│   │   └── index.ts
│   └── tests/
│
├── cli/
├── core/
├── world/
├── runtime/
├── ecs/
├── gas/
└── ...
```

### 8.1 의존성 방향

```text
CLI
 ├── Capability Query
 └── Capability Compiler
           │
           ├── TypeScript Compiler API
           └── Capability Schema

Capability Query
 └── Capability Schema

Engine Runtime
 └── Capability Compiler에 의존하지 않음
```

초기 구현에서는 패키지 분리가 불필요한 복잡성을 유발한다면 단일 패키지 내부 모듈로 시작해도 된다.

중요한 것은 책임과 의존성의 분리다.

---

## 9. Package Discovery

### 9.1 목적

엔진에 새로운 패키지가 추가될 때 Capability Compiler의 소스 코드를 수정하지 않고 해당 패키지를 발견할 수 있어야 한다.

### 9.2 발견 기준

기존 프로젝트 구조에 따라 다음 정보를 활용한다.

- Workspace 설정
- package.json
- package exports
- TypeScript project references
- 기존 엔진 패키지 구성 규칙

패키지 목록을 Capability Compiler 내부에 하드코딩하지 않는다.

```typescript
// 지양
const packages = [
  'core',
  'world',
  'ecs',
  'gas',
  'physics'
];
```

```typescript
// 지향
const packages = discoverWorkspacePackages(workspace);
```

### 9.3 공개 API 경계

모든 소스 파일의 모든 export를 무조건 Capability로 취급하지 않는다.

패키지의 실제 공개 진입점을 기준으로 접근 가능한 API를 발견한다.

다음 항목은 기본적으로 제외하거나 별도로 분류한다.

- 내부 전용 함수
- 테스트 코드
- 벤치마크
- 빌드 스크립트
- 비공개 구현체
- 외부에 노출되지 않은 IR Handler
- 내부 유틸리티

패키지의 공개 API가 일반 함수와 선언형 합성 함수를 모두 포함한다면 기존 타입 및 선언 규약을 이용하여 분류한다.

정확한 분류가 어려운 경우에는 일반 공개 함수와 합성 후보 함수를 구분하고, 불확실한 함수는 별도의 상태로 표현한다.

---

## 10. Capability Identity

각 Capability는 조회 가능한 고유 식별자를 가져야 한다.

### 10.1 식별자 구성

다음과 같은 정보를 기반으로 구성한다.

```text
Package Identity
    +
Public Export Path
    +
Exported Symbol
```

예시:

```text
@everlight/time::seconds
@everlight/time::delay
@everlight/flow::sequence
@everlight/gas::ability.define
```

사용자 친화적인 별칭을 추가로 제공할 수 있다.

```text
time.seconds
time.delay
flow.sequence
ability.define
```

단, 별칭을 고유 식별자로 무조건 사용하지 않는다.

패키지 간 이름 충돌 가능성을 고려한다.

### 10.2 식별자 규칙

- 파일 경로를 영구 식별자로 사용하지 않는다.
- 소스 코드의 줄 번호를 식별자로 사용하지 않는다.
- 내부 컴파일러 심볼 ID를 영구 식별자로 사용하지 않는다.
- 동일한 이름을 가진 다른 패키지의 함수를 구분한다.
- Re-export 및 alias를 추적한다.
- 함수의 공개 API 이름이 유지되는 내부 리팩토링에서 식별자가 불필요하게 변경되지 않도록 한다.
- 기존 Everlight의 공통 식별 체계가 존재한다면 이를 우선 재사용한다.

공개 경로 자체가 변경되는 경우에는 Capability 식별자가 변경될 수 있다. 장기적인 이름 변경 호환성 정책은 별도로 검토한다.

---

## 11. Capability Schema

Capability Manifest는 버전이 명시된 구조화된 스키마를 사용한다.

아래 인터페이스는 설계 예시이며 기존 엔진의 타입 및 식별자 규칙에 맞게 조정한다.

```typescript
interface CapabilityManifest {
  schemaVersion: number;
  generatorVersion: string;

  packages: PackageDescriptor[];
  capabilities: CapabilityDescriptor[];
  types: TypeDescriptor[];

  diagnostics: CapabilityDiagnostic[];

  contentHash: string;
}
```

### 11.1 Package Descriptor

```typescript
interface PackageDescriptor {
  id: string;
  name: string;
  version?: string;

  entrypoints: string[];
  capabilities: string[];
}
```

### 11.2 Capability Descriptor

```typescript
interface CapabilityDescriptor {
  id: string;

  packageId: string;
  name: string;
  exportPath: string;

  kind: CapabilityKind;

  signatures: SignatureDescriptor[];

  documentation?: DocumentationDescriptor;

  aliases?: string[];

  ir?: IRRelationshipDescriptor;

  source?: SourceReference;
}
```

### 11.3 Capability Kind

```typescript
type CapabilityKind =
  | 'function'
  | 'constructor'
  | 'factory'
  | 'unknown';
```

실제 엔진에 필요한 분류만 도입한다.

Action, Condition, Expression, Modifier 등의 분류가 기존 IR 또는 타입 시스템에 존재한다면 중복된 분류 체계를 새로 만들지 않는다.

### 11.4 Signature Descriptor

```typescript
interface SignatureDescriptor {
  typeParameters: TypeParameterDescriptor[];

  parameters: ParameterDescriptor[];

  returns: TypeReference;
}
```

### 11.5 Parameter Descriptor

```typescript
interface ParameterDescriptor {
  name: string;

  type: TypeReference;

  optional: boolean;
  variadic: boolean;

  hasDefault: boolean;

  defaultValue?: unknown;

  documentation?: string;
}
```

기본값은 정적으로 안전하게 표현할 수 있는 경우에만 기록한다.

분석 과정에서 기본값 표현식을 실행하지 않는다.

### 11.6 Type Parameter Descriptor

```typescript
interface TypeParameterDescriptor {
  name: string;

  constraint?: TypeReference;
  default?: TypeReference;
}
```

### 11.7 Documentation Descriptor

```typescript
interface DocumentationDescriptor {
  summary?: string;

  remarks?: string;

  examples?: string[];

  deprecated?: {
    message?: string;
  };

  tags?: Record<string, string[]>;
}
```

기존 JSDoc에서 정보를 추출한다.

존재하지 않는 설명이나 예제를 임의로 생성하지 않는다.

### 11.8 Source Reference

```typescript
interface SourceReference {
  file: string;

  line?: number;
  column?: number;
}
```

Source Reference는 디버깅 및 상세 탐색을 위한 보조 정보다.

고유 식별자로 사용하지 않는다.

절대 경로 대신 가능한 한 프로젝트 상대 경로를 사용한다.

---

## 12. Type System Extraction

### 12.1 목적

함수의 입력과 반환 타입을 AI와 외부 도구가 기계적으로 이해할 수 있도록 표현한다.

단순히 TypeScript 타입을 문자열로 저장하는 것만으로는 향후 합성 가능성 분석에 한계가 있다.

따라서 사람이 읽을 수 있는 타입 표현과 구조화된 타입 표현을 함께 제공한다.

### 12.2 Type Reference

```typescript
interface TypeReference {
  display: string;

  ref?: string;

  structure?: TypeExpression;
}
```

예시:

```json
{
  "display": "Duration",
  "ref": "@everlight/time::Duration"
}
```

```json
{
  "display": "Action[]",
  "structure": {
    "kind": "array",
    "element": {
      "display": "Action",
      "ref": "@everlight/core::Action"
    }
  }
}
```

### 12.3 지원해야 하는 타입

| 타입 종류 | 예시 |
|---|---|
| Primitive | number, string, boolean |
| Literal | `"running"`, `100` |
| Named | Duration, Action |
| Union | Action \| Condition |
| Intersection | Position & Velocity |
| Array | Action[] |
| Tuple | [number, number, number] |
| Object | { x: number; y: number } |
| Generic | Expression<T> |
| Type Parameter | T |
| Function | (value: number) => Action |
| Branded Type | EntityId, WorldId |
| Special | unknown, never, any, void |
| Unresolved | 정적으로 정규화할 수 없는 타입 |

복잡한 conditional type, mapped type, recursive type 등은 가능한 범위에서 지원한다.

완전한 TypeScript 타입 시스템을 JSON으로 재구현하려고 하지 않는다.

지원하기 어려운 타입은 원래의 표시 문자열과 함께 unresolved 상태로 보존한다.

### 12.4 Type Descriptor

```typescript
interface TypeDescriptor {
  id: string;

  packageId?: string;

  name?: string;

  kind: string;

  display: string;

  definition?: TypeExpression;

  documentation?: DocumentationDescriptor;
}
```

### 12.5 타입 중복 제거

동일한 공개 타입이 여러 함수에서 사용되더라도 타입 정의를 불필요하게 반복 저장하지 않는다.

```text
Capability A ──┐
Capability B ──┼── Type: Action
Capability C ──┘
```

공통 타입은 Type Index에 저장하고 함수에서는 해당 타입을 참조한다.

### 12.6 순환 참조

재귀 타입과 상호 참조 타입을 분석할 때 무한 재귀가 발생하지 않도록 한다.

분석 과정에서 방문한 타입을 추적하고, 이미 분석 중인 타입은 참조로 표현한다.

---

## 13. Function Signature Extraction

다음과 같은 함수 선언 형태를 지원한다.

### 13.1 일반 함수

```typescript
export function seconds(value: number): Duration {
  // ...
}
```

### 13.2 Arrow Function

```typescript
export const seconds = (value: number): Duration => {
  // ...
};
```

### 13.3 Optional Parameter

```typescript
export function spawn(
  entity: EntityDefinition,
  count?: number
): Action {
  // ...
}
```

### 13.4 Default Parameter

```typescript
export function repeat(
  action: Action,
  count = 1
): Action {
  // ...
}
```

### 13.5 Rest Parameter

```typescript
export function sequence(
  ...actions: Action[]
): Action {
  // ...
}
```

### 13.6 Generic Function

```typescript
export function choose<T>(
  ...values: T[]
): Expression<T> {
  // ...
}
```

### 13.7 Overload

```typescript
export function vector(x: number, y: number): Vector2;

export function vector(
  x: number,
  y: number,
  z: number
): Vector3;
```

모든 공개 호출 시그니처를 보존한다.

구현 시그니처를 실제 공개 오버로드와 혼동하지 않는다.

### 13.8 Namespace 및 Object Export

Everlight의 공개 API가 다음과 같은 형태라면 이를 발견할 수 있어야 한다.

```typescript
export const time = {
  seconds,
  minutes,
  delay
};
```

```typescript
export const world = {
  define,
  instance,
  running,
  paused
};
```

실제 외부에서 접근 가능한 공개 함수 경로를 추출한다.

모든 객체를 무제한으로 재귀 탐색하지 않는다.

공개 네임스페이스 구조와 callable member를 중심으로 분석하며 순환 참조 및 과도한 탐색 깊이를 방지한다.

---

## 14. IR Relationship Extraction

### 14.1 목적

Everlight의 공개 합성 함수와 해당 함수가 생성하는 IR 노드 사이의 관계를 정적으로 발견한다.

이 기능은 일반적인 TypeScript API 분석기와 Everlight Capability Compiler를 차별화하는 중요한 요소다.

단, P0 구현을 지연시키지 않도록 P1 범위로 분류한다.

### 14.2 기본적인 관계

```text
Public Function
      │
      ▼
IR Constructor
      │
      ▼
IR Node Kind
```

예시:

```typescript
export function delay(duration: Duration): Action {
  return node('time.delay', {
    duration
  });
}
```

추출 가능한 정보:

```json
{
  "capability": "time.delay",
  "ir": {
    "status": "resolved",
    "kinds": ["time.delay"]
  }
}
```

### 14.3 IR Relationship Descriptor

```typescript
interface IRRelationshipDescriptor {
  status:
    | 'resolved'
    | 'partial'
    | 'unresolved'
    | 'not-applicable';

  kinds: string[];

  evidence?: IRRelationshipEvidence[];
}
```

### 14.4 추출 전략

기존 엔진의 실제 IR 생성 규약을 조사한 후 다음 순서로 접근한다.

1. 반환 타입에 포함된 IR discriminator 확인
2. 기존 IR 스키마 또는 선언 정의 확인
3. 공통 IR 팩토리 함수 호출 분석
4. 정적인 문자열 또는 상수 식별자 분석
5. 제한된 범위의 래퍼 함수 분석
6. 복수의 IR 생성 가능성이 존재하는 경우 모든 확인 가능한 후보 수집

가능하면 함수 본문의 복잡한 제어 흐름 분석보다 기존 타입과 선언 구조를 활용한다.

### 14.5 정적 분석의 한계

다음과 같은 경우 IR 관계를 확정하지 못할 수 있다.

```typescript
export function createAction(kind: string): Action {
  return node(kind, {});
}
```

이 경우 임의의 IR 종류를 추측하지 않는다.

```json
{
  "status": "unresolved",
  "kinds": []
}
```

조건 분기에 따라 여러 IR 노드를 생성하는 경우에는 확인 가능한 후보와 분석 상태를 기록한다.

분석을 위해 실제 엔진 함수를 실행하지 않는다.

### 14.6 IR과 함수 식별자 분리

하나의 IR 종류를 여러 공개 함수가 생성할 수 있다.

하나의 공개 함수가 여러 IR 종류를 생성할 수도 있다.

따라서 함수 식별자와 IR 식별자가 항상 일대일 대응한다고 가정하지 않는다.

---

## 15. Capability Manifest

### 15.1 생성 결과 예시

```json
{
  "schemaVersion": 1,
  "generatorVersion": "0.1.0",
  "packages": [
    {
      "id": "@everlight/time",
      "name": "@everlight/time",
      "entrypoints": ["."],
      "capabilities": [
        "@everlight/time::seconds",
        "@everlight/time::delay"
      ]
    }
  ],
  "capabilities": [
    {
      "id": "@everlight/time::seconds",
      "packageId": "@everlight/time",
      "name": "seconds",
      "exportPath": "seconds",
      "kind": "function",
      "signatures": [
        {
          "typeParameters": [],
          "parameters": [
            {
              "name": "value",
              "type": {
                "display": "number"
              },
              "optional": false,
              "variadic": false,
              "hasDefault": false
            }
          ],
          "returns": {
            "display": "Duration",
            "ref": "@everlight/time::Duration"
          }
        }
      ]
    },
    {
      "id": "@everlight/time::delay",
      "packageId": "@everlight/time",
      "name": "delay",
      "exportPath": "delay",
      "kind": "function",
      "signatures": [
        {
          "typeParameters": [],
          "parameters": [
            {
              "name": "duration",
              "type": {
                "display": "Duration",
                "ref": "@everlight/time::Duration"
              },
              "optional": false,
              "variadic": false,
              "hasDefault": false
            }
          ],
          "returns": {
            "display": "Action",
            "ref": "@everlight/core::Action"
          }
        }
      ],
      "ir": {
        "status": "resolved",
        "kinds": ["time.delay"]
      }
    }
  ],
  "types": [
    {
      "id": "@everlight/time::Duration",
      "name": "Duration",
      "kind": "named",
      "display": "Duration"
    },
    {
      "id": "@everlight/core::Action",
      "name": "Action",
      "kind": "named",
      "display": "Action"
    }
  ],
  "diagnostics": [],
  "contentHash": "sha256:..."
}
```

### 15.2 저장 위치

초기에는 통합 Manifest 하나를 생성하는 방식으로 시작한다.

```text
dist/
└── capabilities.json
```

패키지별 Manifest가 실제 배포 구조에 필요한 경우 이후 확장한다.

```text
dist/
└── capabilities/
    ├── index.json
    ├── core.json
    ├── time.json
    ├── ecs.json
    └── gas.json
```

### 15.3 결정론적 생성

다음 규칙을 적용한다.

- 패키지와 Capability의 정렬 순서 고정
- 타입 정의의 정렬 순서 고정
- 플랫폼 종속 경로 정규화
- 불필요한 절대 경로 제거
- 비결정적인 내부 심볼 ID 제거
- 타임스탬프를 콘텐츠 해시 계산에서 제외하거나 별도 관리
- 콘텐츠 해시 필드 자체는 해시 계산에서 제외
- 동일한 입력에 대한 동일한 직렬화 결과 보장

### 15.4 생성 결과물 관리

Capability Manifest를 사람이 직접 수정하지 않는다.

Manifest를 Git에 포함할지 여부는 기존 생성 결과물 관리 정책에 따른다.

Git에 포함하는 경우 CI에서 재생성 결과와 기존 Manifest의 일치 여부를 검증한다.

Git에 포함하지 않는 경우 빌드 과정에서 반드시 생성되도록 한다.

---

## 16. Capability Query API

### 16.1 목적

AI와 외부 도구가 전체 Manifest를 컨텍스트에 포함하지 않고 필요한 정보만 조회할 수 있도록 한다.

초기에는 범용적인 조회 API만 제공한다.

```typescript
const manifest = capability.load(
  'dist/capabilities.json'
);

capability.overview(manifest);

capability.list(manifest, {
  package: '@everlight/time'
});

capability.search(manifest, {
  query: 'delay'
});

capability.describe(
  manifest,
  '@everlight/time::delay'
);
```

위 코드는 제안 인터페이스다.

기존 Everlight의 함수형 API 및 패키지 규칙에 맞게 조정한다.

### 16.2 조회 기능

| 기능 | 설명 |
|---|---|
| overview | 전체 패키지 및 역량 개요 |
| list | 조건에 맞는 Capability 목록 |
| search | 이름, 경로, 설명 기반 검색 |
| describe | 특정 Capability 상세 명세 |
| types | 공개 타입 목록 |
| describeType | 특정 타입 상세 명세 |
| findByIR | IR 종류와 관련된 Capability 조회 |
| accepts | 특정 타입을 입력받는 함수 조회 |
| returns | 특정 타입을 반환하는 함수 조회 |

### 16.3 검색 방식

초기 검색은 결정론적인 문자열 및 구조화된 필터를 사용한다.

- 정확한 식별자 일치
- 함수 이름 일치
- 패키지 이름 일치
- 네임스페이스 일치
- 부분 문자열 일치
- 기존 JSDoc 설명 검색
- 입력 및 반환 타입 필터

검색 결과의 순서가 동일한 입력에서 일관되도록 한다.

자연어 의미 검색은 이번 마일스톤에서 구현하지 않는다.

### 16.4 Progressive Discovery

조회 결과의 정보량을 제어한다.

```text
Level 0: Package Overview
Level 1: Capability Summary
Level 2: Capability Signature
Level 3: Full Descriptor
```

목록 조회에서 모든 타입 정의와 문서를 반환하지 않는다.

상세 조회가 필요한 경우에만 추가 정보를 반환한다.

### 16.5 페이지네이션

대규모 Capability 목록을 고려하여 다음 옵션을 제공한다.

```typescript
interface QueryOptions {
  limit?: number;
  offset?: number;
}
```

조회 결과에는 전체 결과 개수와 반환 범위를 포함할 수 있다.

AI가 엔진의 전체 기능을 한 번에 읽어야 하는 구조를 피한다.

---

## 17. CLI 인터페이스

기존 Everlight CLI가 존재한다면 해당 명령 체계에 통합한다.

별도의 독립 CLI를 불필요하게 만들지 않는다.

다음은 목표 사용 사례다.

```bash
# Capability Manifest 생성
everlight capability generate

# 엔진 역량 개요
everlight capability overview

# 공개 기능 목록
everlight capability list

# 패키지별 조회
everlight capability list --package @everlight/time

# 기능 검색
everlight capability search delay

# 함수 상세 조회
everlight capability describe time.delay

# 타입 목록 조회
everlight capability types

# 타입 상세 조회
everlight capability describe-type Duration

# 반환 타입 기반 조회
everlight capability list --returns Action

# 입력 타입 기반 조회
everlight capability list --accepts Duration

# IR 종류 기반 조회
everlight capability list --ir time.delay

# 기계 판독형 출력
everlight capability describe time.delay --json
```

실제 명령어 순서와 이름은 기존 CLI의 verb-first 또는 기타 명령 규칙을 우선한다.

### 17.1 출력 형식

사람을 위한 출력과 기계를 위한 출력을 분리한다.

```text
time.delay

Package: @everlight/time

Signature:
  delay(duration: Duration): Action

IR:
  time.delay
```

JSON 출력은 추가적인 문자열 가공 없이 AI 또는 외부 프로그램이 직접 파싱할 수 있어야 한다.

### 17.2 종료 코드

| 상황 | 종료 코드 예시 |
|---|---|
| 정상 조회 | 0 |
| 명령어 또는 인자 오류 | 1 |
| Manifest 누락 또는 손상 | 1 |
| Capability 미발견 | 1 |
| 생성 실패 | 1 |

기존 CLI에 정의된 종료 코드 정책이 있다면 이를 따른다.

검색 결과가 0건인 것은 정상적인 검색 결과로 처리할 수 있다.

---

## 18. 타입 기반 합성 후보 탐색

### 18.1 목적

함수 사이의 합성 관계를 사람이 직접 관리하지 않고 타입 정보를 기반으로 탐색한다.

```typescript
seconds(value: number): Duration

delay(duration: Duration): Action

sequence(...actions: Action[]): Action
```

위 함수의 타입 정보를 이용하면 다음과 같은 후보 관계를 도출할 수 있다.

```text
seconds()
    │
    ▼
 Duration
    │
    ▼
 delay()
    │
    ▼
  Action
    │
    ▼
 sequence()
```

### 18.2 후보 탐색 방식

초기에는 다음 정보를 인덱싱한다.

- 함수 반환 타입
- 함수 입력 타입
- 공통 타입 식별자
- Rest Parameter의 요소 타입
- 공개 타입 별칭

타입의 이름이 동일하다는 이유만으로 실제 합성이 유효하다고 판단하지 않는다.

### 18.3 합성 가능성의 구분

```typescript
type Compatibility =
  | 'exact'
  | 'assignable'
  | 'candidate'
  | 'unknown'
  | 'incompatible';
```

- exact: 동일한 정규화 타입으로 확인됨
- assignable: TypeScript 타입 검사로 할당 가능성이 확인됨
- candidate: 제한적인 인덱스 분석에 따른 후보
- unknown: 분석 정보 부족
- incompatible: 검사 범위에서 호환되지 않음

제네릭, 오버로드 및 복수 매개변수가 존재하는 경우 단일 타입의 호환성만으로 전체 호출의 유효성을 보장할 수 없다.

### 18.4 정밀 검증

필요한 경우 TypeScript Compiler API를 이용하여 실제 타입 할당 가능성을 검사한다.

Manifest만으로 모든 TypeScript 타입 관계를 재현하려고 하지 않는다.

기본 조회에서는 Manifest를 사용하고, 정밀 검증에서는 컴파일러 기반 분석을 활용하는 방식으로 책임을 구분한다.

### 18.5 확장성

모든 함수 쌍의 합성 관계를 사전에 생성하지 않는다.

함수가 N개 존재할 때 모든 조합을 검사하는 O(N²) 방식은 엔진 규모가 증가할수록 비효율적이다.

타입 인덱스를 통해 후보를 좁힌 후 필요한 관계만 검사한다.

### 18.6 주의 사항

타입 호환성은 합성의 필요조건이지 충분조건은 아니다.

실행 컨텍스트, 부수 효과, 실행 순서 및 도메인 제약 검증은 후속 마일스톤에서 다룬다.

---

## 19. Build Integration

### 19.1 목표

Capability Manifest를 갱신하기 위해 개발자가 별도의 작업을 기억할 필요가 없어야 한다.

```text
Source Change
     │
     ▼
Existing Build Pipeline
     │
     ├── TypeScript Build
     │
     ├── Capability Generation
     │
     └── Manifest Validation
     │
     ▼
Build Artifacts
```

### 19.2 빌드 연동 원칙

- 기존 빌드 도구를 재사용한다.
- 기존 TypeScript 분석 결과를 재사용할 수 있다면 우선 검토한다.
- Capability 생성기의 오류가 조용히 무시되지 않도록 한다.
- 실패한 생성 결과로 기존 정상 Manifest를 덮어쓰지 않는다.
- Manifest 파일은 임시 파일에 생성한 후 성공 시 교체한다.
- 분석 대상 패키지가 빌드 도중 생성한 결과물을 다시 분석하여 순환하는 문제가 발생하지 않도록 한다.
- 생성기가 자신의 내부 함수를 게임 합성 Capability로 노출하지 않도록 공개 분석 범위를 설정한다.

### 19.3 개발 환경

초기 구현은 전체 분석을 수행해도 된다.

정확성과 안정성을 우선한다.

이후 성능 측정 결과에 따라 증분 분석을 도입한다.

### 19.4 CI

CI에서 다음 항목을 검증한다.

```text
1. TypeScript 타입 검사
2. Capability Manifest 생성
3. Manifest 스키마 검증
4. Capability 관련 테스트
5. 생성 결과의 결정론 검증
6. 미해결 분석 진단 확인
```

치명적인 분석 오류와 지원하지 않는 타입에 대한 경고를 구분한다.

---

## 20. Incremental Analysis

P0 구현 이후 필요에 따라 도입한다.

### 20.1 변경 감지 대상

- TypeScript 소스 코드
- 공개 Export
- package.json
- tsconfig
- 관련 타입 정의
- 의존 패키지
- Capability Compiler 버전
- Manifest Schema 버전

### 20.2 처리 흐름

```text
File Change
     │
     ▼
Affected Package Detection
     │
     ▼
Dependency Analysis
     │
     ▼
Affected Capability Extraction
     │
     ▼
Manifest Update
```

함수 구현 파일이 변경되지 않았더라도 의존 타입이 변경되면 해당 함수의 Capability 정보가 변경될 수 있다.

단순 파일 수정 시간만으로 분석 결과를 재사용하지 않는다.

TypeScript의 Incremental Program 또는 Watch Program을 활용할 수 있는지 검토한다.

---

## 21. Diagnostics

Capability Compiler는 분석 과정에서 발견한 문제를 구조화된 진단 정보로 제공한다.

```typescript
interface CapabilityDiagnostic {
  code: string;

  severity:
    | 'info'
    | 'warning'
    | 'error';

  message: string;

  packageId?: string;

  capabilityId?: string;

  source?: SourceReference;
}
```

### 21.1 진단 예시

| 코드 | 의미 |
|---|---|
| CAP001 | 패키지 진입점 해석 실패 |
| CAP002 | 공개 심볼 해석 실패 |
| CAP003 | 중복 Capability 식별자 |
| CAP004 | 타입 정규화 미지원 |
| CAP005 | IR 관계 해석 불가 |
| CAP006 | Manifest 스키마 불일치 |
| CAP007 | 타입 참조 누락 |
| CAP008 | 분석 프로그램 구성 실패 |

정적으로 IR 관계를 해석할 수 없다는 사실은 반드시 전체 생성 실패를 의미하지 않는다.

반면 식별자 충돌이나 Manifest의 구조적 손상은 오류로 처리한다.

분석 결과가 부분적인 경우 그 사실을 외부 도구가 확인할 수 있어야 한다.

---

## 22. 성능 요구사항

Capability Compiler는 엔진의 개발 생산성을 저해하지 않아야 한다.

### 22.1 초기 측정 지표

| 지표 | 측정 목적 |
|---|---|
| 전체 분석 시간 | 빌드 추가 비용 |
| 패키지별 분석 시간 | 병목 패키지 식별 |
| 최대 메모리 사용량 | 대규모 프로젝트 대응 |
| Capability 개수 | 엔진 공개 역량 규모 |
| 타입 개수 | 타입 그래프 규모 |
| Manifest 크기 | 저장 및 전달 비용 |
| 목록 조회 시간 | 기본 탐색 성능 |
| 상세 조회 시간 | AI 반복 조회 비용 |
| 검색 응답 크기 | AI 컨텍스트 소비량 |

현재 코드베이스의 규모와 기존 빌드 시간을 먼저 측정한다.

측정 없이 임의의 성능 목표를 확정하지 않는다.

### 22.2 최적화 원칙

- 동일한 타입의 반복 분석 방지
- 심볼 분석 결과 캐싱
- 타입 순환 참조 처리
- 전체 함수 쌍 비교 방지
- 조회 시 불필요한 소스 재분석 방지
- 필요한 정보만 반환
- 개발 및 배포 환경의 의존성 분리

---

## 23. 테스트 전략

### 23.1 Unit Test

다음 항목을 독립적으로 검증한다.

- Package Discovery
- Export Discovery
- Symbol Resolution
- Signature Extraction
- Type Extraction
- JSDoc Extraction
- Capability Identity
- Manifest Serialization
- Query Filtering
- Diagnostics

### 23.2 Fixture Test

작은 TypeScript 테스트 패키지를 구성하여 분석 결과를 검증한다.

```text
fixtures/
├── basic-function/
├── arrow-function/
├── namespace-export/
├── re-export/
├── alias/
├── generic/
├── overload/
├── optional-parameter/
├── default-parameter/
├── rest-parameter/
├── branded-type/
├── recursive-type/
├── circular-reference/
├── ir-constructor/
└── dynamic-ir/
```

### 23.3 Snapshot Test

동일한 Fixture로부터 생성된 Capability Manifest가 기대한 결과와 일치하는지 검증한다.

Snapshot은 테스트 기대값이며 운영 Manifest의 별도 관리 원천으로 사용하지 않는다.

### 23.4 Integration Test

실제 Everlight 패키지를 대상으로 다음을 검증한다.

```text
Engine Package
      │
      ▼
Capability Compiler
      │
      ▼
Manifest
      │
      ▼
Query API
      │
      ▼
CLI Output
```

### 23.5 자동 갱신 검증

가장 중요한 테스트 시나리오다.

| 변경 사항 | 기대 결과 |
|---|---|
| 공개 함수 추가 | Capability 자동 추가 |
| 공개 함수 삭제 | Capability 자동 제거 |
| 매개변수 타입 변경 | Signature 자동 변경 |
| 반환 타입 변경 | Type Reference 자동 변경 |
| 오버로드 추가 | Signature 목록 자동 갱신 |
| 패키지 추가 | Package 자동 발견 |
| 패키지 제거 | 관련 Capability 자동 제거 |
| 공개 Export 제거 | Capability 목록에서 제거 |
| 내부 파일 이동 | 공개 식별자 유지 |
| JSDoc 수정 | 설명 자동 갱신 |
| 의존 타입 수정 | 관련 타입 정보 갱신 |
| IR 식별자 수정 | 추출 가능한 IR 관계 갱신 |

위 시나리오에서 Capability Compiler의 별도 코드 수정이 발생하지 않아야 한다.

### 23.6 Negative Test

다음 상황을 검증한다.

- 잘못된 tsconfig
- 누락된 패키지 진입점
- 중복 식별자
- 해석할 수 없는 타입
- 순환 타입
- 동적 IR 식별자
- 손상된 Manifest
- 존재하지 않는 Capability 조회
- 지원하지 않는 Manifest 버전

오류가 발생해도 분석 불가능한 정보를 정상 정보로 위장하지 않아야 한다.

---

## 24. 구현 마일스톤

### Milestone 1 — Existing Architecture Discovery

목표:

기존 Everlight의 공개 API, 타입 시스템, IR 및 빌드 구조를 파악한다.

결과물:

- 현재 공개 API 발견 규칙
- 재사용 가능한 타입 및 IR 규약
- 패키지 통합 방안
- 실제 구현 계획

### Milestone 2 — Minimal Capability Compiler

목표:

공개 함수와 기본 시그니처를 자동 추출한다.

포함 범위:

- 패키지 발견
- 공개 Export 발견
- 함수 식별
- 매개변수 추출
- 반환 타입 추출
- Capability 식별자 생성
- 기본 Manifest 생성

완료 기준:

새로운 공개 함수 하나를 추가하고 빌드하면 Manifest에 자동 반영된다.

### Milestone 3 — Type and Signature Completeness

목표:

실제 엔진의 다양한 함수 선언과 타입을 안정적으로 분석한다.

포함 범위:

- 제네릭
- 오버로드
- Optional Parameter
- Rest Parameter
- Namespace
- Re-export
- Branded Type
- Type Reference
- JSDoc

완료 기준:

실제 엔진의 공개 합성 API를 분석할 수 있으며 지원하지 않는 형태는 명시적으로 진단된다.

### Milestone 4 — Query and Build Integration

목표:

생성된 Manifest를 외부에서 조회할 수 있도록 한다.

포함 범위:

- Overview
- List
- Search
- Describe
- JSON 출력
- 기존 빌드 연동
- CI 검증

완료 기준:

AI가 소스 코드를 읽지 않고 Manifest 조회만으로 함수의 존재와 공개 호출 시그니처를 파악할 수 있다.

**이번 One Thing의 핵심 완료 지점은 Milestone 4다.**

### Milestone 5 — IR Relationship Extraction

목표:

공개 함수와 정적으로 확인 가능한 IR 종류 사이의 관계를 추출한다.

P0 완료 이후 기존 IR 구조에 적합한 방식으로 구현한다.

### Milestone 6 — Composition Discovery

목표:

타입 정보를 이용하여 합성 후보를 탐색한다.

타입 기반 후보와 실제 호출 유효성을 구분한다.

### Milestone 7 — Incremental Analysis

목표:

실제 성능 측정 결과를 기반으로 분석 비용을 줄인다.

필요한 경우에만 도입한다.

---

## 25. Definition of Done

이번 마일스톤의 완료 여부는 다음 기준으로 판단한다.

### 기능적 완료 기준

- [ ] 엔진의 분석 대상 패키지를 자동 발견한다.
- [ ] 패키지의 공개 API를 자동 발견한다.
- [ ] 공개 합성 함수를 발견하거나 분류 상태를 제공한다.
- [ ] 함수 시그니처를 추출한다.
- [ ] 입력 및 반환 타입을 추출한다.
- [ ] 제네릭과 오버로드를 보존한다.
- [ ] 기존 JSDoc을 추출한다.
- [ ] 안정적인 Capability 식별자를 제공한다.
- [ ] 버전이 명시된 JSON Manifest를 생성한다.
- [ ] Manifest의 구조를 검증한다.
- [ ] 기본 목록 및 상세 조회를 제공한다.
- [ ] 기계 판독형 JSON 출력을 제공한다.
- [ ] 기존 빌드 프로세스에 통합한다.
- [ ] 분석 불가능한 정보를 명시적으로 표현한다.

### 유지보수 완료 기준

- [ ] 공개 함수 추가 시 별도의 Registry 수정이 필요하지 않다.
- [ ] 공개 함수 삭제 시 Manifest에서 자동 제거된다.
- [ ] 타입 변경 시 Manifest가 자동 갱신된다.
- [ ] 패키지 추가 시 하드코딩된 패키지 목록 수정이 필요하지 않다.
- [ ] 별도의 AI 전용 명세 파일을 수동 작성하지 않는다.
- [ ] 함수별 CLI 명령어를 추가하지 않는다.
- [ ] 기존 함수 구현 방식에 불필요한 래퍼를 강제하지 않는다.

### 품질 완료 기준

- [ ] 동일한 입력에 대해 동일한 Manifest가 생성된다.
- [ ] 순환 타입 및 참조를 안전하게 처리한다.
- [ ] 기존 엔진 테스트가 정상적으로 통과한다.
- [ ] 기존 공개 API의 호환성을 유지한다.
- [ ] Capability Compiler가 게임 런타임의 필수 의존성에 포함되지 않는다.
- [ ] 생성 실패가 정상 Manifest를 손상시키지 않는다.
- [ ] 주요 성능 지표를 측정하고 기록한다.

---

## 26. 향후 확장 방향

이번 마일스톤에서는 구현하지 않지만 다음 확장과 호환될 수 있도록 설계한다.

```text
Compile-Time Capability Discovery
                │
                ├── MCP Capability Query
                │
                ├── Editor Node Discovery
                │
                ├── API Documentation Generation
                │
                ├── Runtime IR Analysis
                │
                ├── Composition Validation
                │
                ├── Semantic Search
                │
                └── AI Composition Planning
```

특히 향후 런타임 IR 분석과 연결될 때 다음 두 종류의 정보를 구분할 수 있어야 한다.

| 구분 | 의미 |
|---|---|
| Capability Discovery | 엔진이 무엇을 표현할 수 있는가 |
| Runtime Introspection | 현재 무엇이 표현되고 실행되고 있는가 |

컴파일 타임 분석은 엔진의 표현 가능성을 제공한다.

런타임 분석은 실제 선언과 실행 상태를 제공한다.

두 시스템은 상호 보완적이지만 이번 구현에서 하나의 거대한 시스템으로 결합하지 않는다.

---

## 27. 개발 에이전트 수행 지침

당신은 Everlight Engine의 기존 아키텍처를 이해하고 Compile-Time Capability Discovery를 구현하는 개발 에이전트다.

다음 원칙에 따라 작업을 진행한다.

1. 기존 코드베이스를 먼저 조사한다.
2. 기존 설계 문서와 엔진의 핵심 철학을 확인한다.
3. 현재 공개 API 및 패키지 구조를 분석한다.
4. 기존 타입 및 IR 시스템에서 재사용 가능한 정보를 찾는다.
5. 본 제안서의 예시 구조를 무조건 적용하지 않는다.
6. 실제 코드베이스에 적합한 최소 구현 계획을 수립한다.
7. P0 기능부터 구현한다.
8. 실제 엔진 패키지를 대상으로 자동 추출을 검증한다.
9. 기존 빌드 프로세스에 통합한다.
10. 조회 인터페이스를 제공한다.
11. 자동 갱신 및 결정론적 생성 여부를 테스트한다.
12. 기존 엔진 테스트를 실행한다.
13. 성능을 측정한다.
14. 구현 결과와 미해결 제약을 문서화한다.

### 금지 사항

- 모든 함수에 별도의 Capability 등록 코드를 강제하지 않는다.
- 엔진의 기존 공개 API를 이유 없이 변경하지 않는다.
- 별도의 AI 전용 함수 목록을 수동 관리하지 않는다.
- 패키지 목록을 하드코딩하지 않는다.
- 추출 가능한 타입 정보를 중복 작성하지 않는다.
- 정적 분석 과정에서 임의의 엔진 함수를 실행하지 않는다.
- 분석 불가능한 정보를 추측하여 생성하지 않는다.
- 현재 필요하지 않은 런타임 분석기를 구현하지 않는다.
- 벡터 DB나 그래프 DB를 선제적으로 도입하지 않는다.
- P0 구현이 완료되기 전에 과도한 확장 기능을 개발하지 않는다.

### 최종 결과 보고

구현 완료 후 다음 내용을 보고한다.

- 실제 적용된 아키텍처
- 기존 코드에서 재사용한 구조
- 신규 및 수정 패키지
- 공개 Capability 발견 개수
- 추출된 타입 개수
- 분석 성공 및 미해결 항목
- Manifest 크기
- 생성 소요 시간
- 조회 소요 시간
- 실행한 테스트와 결과
- 기존 API 호환성
- 자동 갱신 검증 결과
- 기존 빌드에 추가된 비용
- 남아 있는 기술적 제약
- 후속 마일스톤 제안

---

## 28. 최종 설계 철학

Everlight는 단순히 함수를 실행할 수 있는 엔진을 넘어, 자신이 제공하는 표현 능력을 스스로 설명할 수 있는 엔진을 지향한다.

엔진 개발자가 새로운 기능을 구현하면 해당 기능은 자연스럽게 발견 가능해져야 한다.

엔진 개발자가 AI의 존재를 의식하여 별도의 작업을 반복하지 않아도 AI가 활용할 수 있는 엔진의 역량은 지속적으로 확장되어야 한다.

이번 마일스톤의 성공은 얼마나 많은 분석 기능을 구현했는지가 아니라, 얼마나 적은 추가 유지보수로 정확한 엔진 역량 정보를 제공할 수 있는가에 의해 판단한다.

**Implement once. Discover automatically. Compose freely.**

기능은 한 번만 구현한다.

역량은 자동으로 발견한다.

발견된 역량은 자유롭게 합성한다.
