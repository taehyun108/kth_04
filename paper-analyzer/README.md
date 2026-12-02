# Paper Lens (paper-analyzer)

논문 PDF를 올리면 초록·서론·실험방법·측정방법·결과·향후 연구를 한국어로 정리하는 개인용 웹 앱입니다.
설계와 계획은 저장소 루트의 `DESIGN.md`, `PLAN.md`를 보세요.

## 바로 시작 (pull 한 번으로)

```bash
git pull
cd paper-analyzer
npm install
npm run doctor
npm run dev
```

- OpenAI·Claude 키가 이미 **시스템 환경변수**(`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`)에 있으면 `.env.local`은 필요 없습니다. 앱은 둘 다 읽고, 시스템 변수가 우선합니다. 변수를 새로 만들었다면 터미널(그리고 VS Code)을 다시 열어야 보입니다.
- `npm run doctor`는 어떤 키가 있는지만 알려 줍니다(값은 출력하지 않음).
- 사용할 AI와 모델은 http://localhost:3000/settings 에서 고릅니다.
- GitHub Copilot은 `.github/copilot-instructions.md`와 루트의 `AGENTS.md`를 읽고 작업합니다.

## 준비

- Node.js 22 이상 (`node -v`)
- `.env.example`을 `.env.local`로 복사해 키를 채웁니다. `.env.local`은 Git에 올리지 않습니다.

```bash
cp .env.example .env.local
npm install
npm run dev
```

## 명령

| 명령 | 설명 |
|------|------|
| `npm run dev` | 개발 서버 (http://localhost:3000) |
| `npm run build` | 프로덕션 빌드 |
| `npm run lint` | ESLint |
| `npm run typecheck` | 타입 검사 |
| `npm test` | 단위 테스트 (vitest) |
| `npm run test:e2e` | 브라우저 테스트 (Playwright). 브라우저가 따로 설치된 환경이면 `PW_CHROMIUM_PATH`로 경로 지정 |
| `npm run make:fixture` | `fixtures/hello.pdf` 다시 생성 |
| `npm run fetch:papers` | 시험용 논문 6편을 arXiv에서 내려받고 해시 검증 (저장소에는 올리지 않음) |
| `npm run setup:vendor` | pdf.js·tesseract 자원을 `public/vendor/`로 복사 (설치·개발·빌드 때 자동 실행) |
| `npm run compare:models` | 후보 모델들을 시험 논문으로 비교해 `data/compare-models.md`에 표로 저장. `.env.local`에 `NVIDIA_API_KEY`와 `COMPARE_MODELS`(쉼표로 구분)가 있어야 하며, 없으면 건너뜀 |

## 동작 방식

- 논문 PDF를 올리면 **브라우저 안에서** 쪽마다 글자 계층을 읽습니다. 글자가 거의 없는 쪽(스캔본)만 OCR로 읽습니다.
- pdf.js의 글자 매핑 파일과 tesseract의 워커·언어 데이터(한국어, 영어, 중국어 간체·번체)는 `public/vendor/`에서 제공되어 외부 CDN을 쓰지 않습니다.
- 읽은 결과와 원본 PDF는 `data/papers/<id>/`에 저장됩니다(`PAPER_DATA_DIR`로 위치 변경 가능). `data/`는 Git에 올리지 않습니다.
- OCR은 글자 계층보다 느립니다. 코어 수에 맞춰 작업자 1~3개가 쪽을 나눠 읽습니다. 정확도는 글자 계층보다 낮으므로 결과 화면에 OCR 쪽을 구분해서 표시합니다.
- AI 요약, 그림·표, 기록, 향후 연구 분석의 단계별 내용은 루트의 `PLAN.md`에 있습니다.

## 테스트

`npm run test:e2e`는 먼저 `npm run fetch:papers`로 시험 논문을 받아 두어야 전부 실행됩니다. 스캔본 PDF(`scan-*.pdf`)는 테스트 준비 단계가 내려받은 논문에서 자동으로 만듭니다.
