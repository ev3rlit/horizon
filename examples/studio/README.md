# Everlight Studio · 렌더링 기술 데모

엔진의 정체성을 정하기 전에 만든 실시간 렌더링 데모를 보관하는 폴더입니다. 새 렌더링이 어느 정도 완성되면 여기 있는 프로젝트를 하나씩 `examples/`의 독립된 예제로 옮깁니다. 하위 호환성은 유지하지 않습니다. 자세한 결정은 [결정 이력](../../docs/records/history.ko.md#폴더-구조)에 있습니다.

## 문서

- [월드와 촬영 가이드](docs/GUIDE.md) — 실행 옵션, 촬영, 월드별 구도와 단축키
- [실시간 렌더링 기능 원장](docs/REALTIME.md) — 172개 항목의 수용 기준과 연구 자료
- [Astra Engine 최초 명세](docs/Astra-Engine-Kickoff.ko.md) — 첫 개발 세션의 요구 사항

## 실행

의존성은 저장소 루트에서 `npm ci`로 설치합니다.

```sh
npm --prefix examples/studio run dev
```

- [Studio](http://127.0.0.1:5173/examples/studio/index.html)
- [Player](http://127.0.0.1:5173/examples/studio/player.html?world=01-boreal.json)
- [Meridian](http://127.0.0.1:5173/examples/studio/meridian.html)
- [지형 변형 실험실](http://127.0.0.1:5173/examples/studio/deformation.html)

## 명령

아래처럼 실행합니다. 모든 명령은 저장소 루트를 작업 폴더로 삼으므로 경로 인자는 루트를 기준으로 적습니다.

```sh
npm --prefix examples/studio test
npm --prefix examples/studio run build
npm --prefix examples/studio run worlds:check
npm --prefix examples/studio run play:geology
```

전체 목록은 [`package.json`](package.json)에 있습니다. Electron 앱은 루트에서 `npm start`와 `npm run player`로 실행합니다.

## 구성

| 폴더           | 내용                                                      |
| -------------- | --------------------------------------------------------- |
| `app/`         | Studio 화면과 편집 도구                                   |
| `player/`      | 월드 재생기                                               |
| `walk/`        | Matterhorn 보행 화면                                      |
| `meridian/`    | Meridian 화성 기지                                        |
| `polar-relay/` | Polar Relay 실내 레벨과 오프라인 기준 렌더링 `reference/` |
| `deformation/` | 지형 변형 비교 화면                                       |
| `host/`        | 위 화면들이 함께 쓰는 캔버스, 월드 목록, 다운로드         |
| `works/`       | 월드 11개의 TypeScript 원본                               |
| `worlds/`      | 원본에서 만든 월드 JSON과 표고 격자                       |
| `assets/`      | 질감, 녹음, 사진과 가공한 지형 자료                       |
| `scripts/`     | 자료 가공, 촬영, 보고서와 오프라인 문서 제작              |
| `docs/`        | 데모의 사용법과 렌더링 기록                               |
| `tests/`       | 데모와 기존 렌더러 `src/three`의 검사와 성능 측정         |

개발 서버의 루트는 저장소 루트라서 `/src/`와 `/packages/`의 엔진 소스를 그대로 불러옵니다. 빌드 결과는 `examples/studio/dist/`에 생깁니다.

에디터의 기본 문서와 CLI, 엔진 테스트, 배포 패키지의 견본 월드도 이 폴더의 `worlds/`와 `works/`를 읽습니다.
