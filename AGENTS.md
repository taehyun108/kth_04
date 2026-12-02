# AGENTS.md

AI 코딩 에이전트(Claude Code, Codex, Cursor 등)가 이 저장소에서 따를 공통 규칙이다.

## 프로젝트

논문 PDF를 올리면 초록·서론·실험방법·측정방법·결과·향후 연구를 한국어로 만들어 주는 개인용 웹 앱(Paper Lens, 가칭)이다. 설계는 `DESIGN.md`, 단계별 계획은 `PLAN.md`에 있다. 작업 전에 두 문서를 먼저 읽는다.

현재 상태: 0~7단계 구현 완료(실제 NVIDIA·OpenAlex 호출은 모의 서버로만 시험, 내 PC 확인 전). 7단계(그림 해석·임베딩)는 기본 꺼짐이다. 진행 기록은 `PLAN.md`. 앱 코드는 `paper-analyzer/`에 있다.

## 화면 구조

`/papers` 아래는 3분할이다. 왼쪽 `CategorySidebar`(분류 트리·논문 목록), 가운데 `ReaderPane`(본문), 오른쪽은 `PaperControls`·`AnalysisPanel`·`FuturePanel`. 클라이언트 컴포넌트에서 서버 전용 모듈(`lib/db`, `lib/settings`, `lib/records`의 함수)을 가져오지 않는다(타입만 가능).

## 저장소 주의

- 예전에 이 저장소 기본 브랜치에 있던 여행 플래너(`index.html`, `PLANNING.md`)는 사용자 요청(2026-12-02)으로 삭제했다. 이력(Git)에는 남아 있어 되돌릴 수 있다.
- 이 앱의 작업은 `paper-analyzer/` 안에서만 한다. 문서 4종(`AGENTS.md`, `CLAUDE.md`, `DESIGN.md`, `PLAN.md`)은 루트에 있다.
- `.agents/skills/`는 설치된 스킬이다. 내용을 고치지 않는다.
- `paper-analyzer/AGENTS.md`는 Next.js가 만들고 `next dev`가 다시 만드는 파일이다. 지우지 않는다.

## 기술 스택 (확정, 버전은 설치 시 고정)

Next.js(TypeScript, App Router), React, pdfjs-dist, tesseract.js, better-sqlite3, openai SDK(NVIDIA·OpenAI·Anthropic 호환 엔드포인트와 로컬 모델), docx, zod. Node 22 이상.
`mupdf`는 AGPL이라 쓰지 않는다.

## 명령 (`paper-analyzer/`에서)

```bash
npm install
npm run doctor       # 이 PC 준비 상태와 키 유무 확인(값은 출력하지 않음)
npm run dev          # 개발 서버
npm run lint
npm run typecheck
npm test             # 단위·통합
npm run test:e2e     # Playwright (컨테이너: PW_CHROMIUM_PATH=/opt/pw-browsers/chromium)
npm run fetch:papers # 시험용 논문 내려받기 + 해시 검증 (컨테이너: NODE_USE_ENV_PROXY=1)
```

존재하지 않는 스크립트를 있는 것처럼 실행하지 않는다. 실패하면 출력을 그대로 보고한다.

## 반드시 지킬 규칙

1. **외부 호출은 `lib/egress`만 통과한다.** NVIDIA, OpenAlex 등 어떤 외부 서비스도 이 모듈 밖에서 직접 `fetch`하지 않는다.
2. **"민감 자료" 스위치를 켠 논문은 외부로 보내지 않는다.** AI 분석, 질문 채팅, 그림 해석, 임베딩 모두 포함이다. 기본은 "공개 논문"(출판된 논문만 사용)이지만 이 스위치와 `lib/egress`의 차단은 유지한다. 이 규칙을 약화하는 변경은 사용자 확인 없이 하지 않는다.
3. **비밀 값을 커밋하지 않는다.** `.env*`(`.env.example` 제외), `data/`(DB, PDF, 그림)는 `.gitignore`에 둔다. 키 값을 로그, 문서, 채팅에 쓰지 않는다. 저장소가 GitHub Private이어도 예외가 없다. 키는 사용자 PC의 `.env.local`에만 둔다.
4. **지어내지 않는다.** AI 출력은 근거 쪽 번호와 인용을 코드로 검증한다. 논문에 없는 항목은 "명시 없음"으로 표시한다.
5. 숫자 계산과 규칙은 코드가, 요약과 제안은 AI가 맡는다 (연구 동향 숫자는 OpenAlex 응답을 그대로 쓴다).
6. 사용자에게 보이는 문구와 문서는 한국어로 쓴다. 코드 식별자와 커밋 메시지는 영어로 쓴다.
7. 사용자 PC의 개인 정보(이메일 등)를 외부 서비스에 보내지 않는다.

## 코드 스타일

- TypeScript strict. `any`를 피하고 외부 입력(AI 응답, API 응답)은 zod로 검증한다.
- React·Next.js 코드는 `.agents/skills/vercel-react-best-practices`를 따른다.
- Next.js 16은 이전 버전과 다른 점이 있다. 코드를 쓰기 전에 `paper-analyzer/node_modules/next/dist/docs/`의 관련 문서를 읽는다. pdf.js처럼 브라우저 전역에 의존하는 모듈은 클라이언트에서 동적 `import()`로 불러온다.
- 변경은 작게, 단계(`PLAN.md`)별로 한다. 단계의 완료 조건을 통과하기 전에 다음 단계로 넘어가지 않는다.
- 새 의존성은 라이선스를 확인하고(`npm view <pkg> license`) `DESIGN.md` 표에 추가한다.

## 설치된 스킬 (`.agents/skills/`)

| 스킬 | 쓰는 때 |
|------|---------|
| `grill-me`, `grilling` | 설계를 더 파고들 때 |
| `find-skills` | 필요한 스킬을 찾을 때 (`npx skills find`는 이 환경에서 skills.sh가 막혀 동작하지 않을 수 있다) |
| `pdf` | PDF 추출·OCR 방식 참고 |
| `paper-summarizer`, `paper-summary` | 분석 프롬프트와 출력 구조 참고 (앱 안에서 실행되는 것이 아니라 개발 중 참고용) |
| `vercel-react-best-practices` | React·Next.js 코드 작성·검토 |
| `agent-browser` | 브라우저 자동화. 별도 CLI(`agent-browser`) 설치가 필요하며 아직 없다 |

## GitHub Copilot

`.github/copilot-instructions.md`가 이 파일의 요약이다. 키는 시스템 환경변수 또는 `paper-analyzer/.env.local`에서만 읽는다. Copilot 클라우드 에이전트용 환경은 `.github/workflows/copilot-setup-steps.yml`이 준비하며, 그 에이전트가 키를 쓰게 하려면 저장소 Settings의 `copilot` 환경 시크릿에 넣어야 한다(시스템 환경변수는 전달되지 않는다).

## 완료 보고

작업을 끝낼 때 무엇을 바꿨는지, 어떤 명령으로 확인했는지, 확인하지 못한 것이 무엇인지를 구분해서 적는다.
