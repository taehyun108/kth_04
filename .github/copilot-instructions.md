# GitHub Copilot 지침 (Paper Lens)

이 저장소는 논문 PDF를 한국어로 정리하는 개인용 웹 앱이다. 앱 코드는 `paper-analyzer/`(Next.js 16, TypeScript strict)에 있다.

**작업 전에 `AGENTS.md`, `DESIGN.md`, `PLAN.md`를 읽는다.** 규칙의 원문은 `AGENTS.md`이고 아래는 그 요약이다. 충돌하면 `AGENTS.md`가 우선이다.

## 꼭 지킬 것

1. **외부 호출은 `paper-analyzer/lib/egress`만 통과한다.** OpenAI, Anthropic, NVIDIA, OpenAlex 등 어떤 서비스도 이 모듈 밖에서 직접 `fetch`하지 않는다. AI 호출은 `lib/ai/provider.ts`의 공급자를 쓴다.
2. **"민감 자료" 논문은 외부로 보내지 않는다.** 요약, 질문 채팅, 그림 해석, 임베딩 모두 해당. 이 차단을 약화하는 변경은 하지 않는다.
3. **API 키 값을 코드, 문서, 로그, 커밋, 채팅에 쓰지 않는다.** 키는 시스템 환경변수(`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `NVIDIA_API_KEY`, `OPENALEX_API_KEY`) 또는 `paper-analyzer/.env.local`에서 `process.env`로만 읽는다. `.env*`(단 `.env.example` 제외)와 `data/`는 커밋하지 않는다. 환경변수 값을 출력하지 말고 있는지 없는지만 확인한다(`npm run doctor`).
4. **지어내지 않는다.** AI 출력은 zod로 검증하고 근거 쪽 번호와 인용은 코드로 확인한다. 논문에 없는 항목은 "논문에 명시 없음"으로 표시한다.
5. 숫자 계산과 규칙은 코드가, 요약과 제안은 AI가 맡는다.
6. 사용자에게 보이는 문구와 문서는 한국어, 코드 식별자와 커밋 메시지는 영어.
7. 모델 이름을 코드에 박지 않는다. 설정(`/settings`)이나 환경변수(`*_MODEL`)로 받는다.

## 명령 (`paper-analyzer/`에서)

```bash
npm install
npm run doctor      # 이 PC가 준비됐는지, 키가 있는지(값은 출력하지 않음)
npm run dev         # http://localhost:3000
npm run lint
npm run typecheck
npm test            # 단위 테스트 (vitest)
npm run test:e2e    # 브라우저 테스트 (Playwright, 모의 AI·가짜 OpenAlex 사용)
```

존재하지 않는 명령을 있는 것처럼 실행하지 않는다. 변경한 뒤에는 `lint`, `typecheck`, `test`를 돌리고 결과를 그대로 보고한다. 실제 외부 서비스로 확인하지 못한 것은 "미확인"이라고 적는다.

## 코드 스타일

- `any`를 피하고 외부 입력(AI 응답, API 응답)은 zod로 검증한다.
- 브라우저 전용 모듈(pdf.js, tesseract.js)은 클라이언트에서 동적 `import()`로 불러온다. 클라이언트 컴포넌트에서 서버 전용 모듈(`lib/db`, `lib/settings` 등)을 가져오지 않는다.
- Next.js 16은 이전 버전과 다르다. 새 API를 쓰기 전에 `paper-analyzer/node_modules/next/dist/docs/`를 확인한다.
- 변경은 작게, `PLAN.md`의 단계 단위로 한다. 새 의존성은 라이선스를 확인하고 `DESIGN.md` 표에 추가한다.

## 하지 말 것

- `.agents/skills/` 안의 파일 수정
- 테스트를 건너뛰거나 지워서 통과시키기
- `paper-analyzer/AGENTS.md`(Next.js가 만드는 파일) 삭제
