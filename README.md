# ValueRate AI

검증된 저비용 AI 허브(API 라우터·게이트웨이·코딩 에이전트)와 가성비·고성능 AI 모델을
**1차 공식 출처(1st-Party)만**으로 비교·탐색하고, 신규 모델 편입·가격 갱신·단종 정리·신규 사이트 발굴까지
자동화하는 정적 웹 디렉토리입니다.

- 2차 블로그·리뷰·커뮤니티 글은 수집 대상에서 완전히 배제합니다.
- 모든 허브·모델 레코드는 `sourceUrls[]`(비어 있지 않은 1차 공식 URL)와 `lastVerifiedAt`을 필수로 가집니다.
- 문서에서 확인되지 않은 수치는 추측하지 않고 `null`로 처리합니다.

## 기술 스택

| 영역 | 구성 |
|---|---|
| 프론트엔드 | Astro 5 (정적 사이트) + React Islands + Tailwind CSS 4 |
| 공유 스키마·검증 | TypeScript + Zod (`shared/schema.ts` 단일 스키마) |
| 수집·발굴 | Node.js + 내장 `fetch` (공식 JSON API·GitHub Releases) + `@google/genai` Structured Output (선택적 Tier 2) |
| 자동 운영·배포 | GitHub Actions (일일 동기화 + 주간 발굴) + Dependabot + Cloudflare Pages |

## 화면

| 경로 | 내용 |
|---|---|
| `/` | 개요 — KPI(활성 허브, 마크업 0%, 검증 시각), 0% 허브, 최저가 모델, 계산기 미리보기, 최근 브리핑 |
| `/hubs` | 허브 & 에이전트 디렉토리 — KPI 바, 필 필터 탭, 속성 토글, 상세 드로어(요금 원장·스니펫 복사·공식 출처) |
| `/models` | 가성비 모델 카탈로그 — 모달리티·컨텍스트·단가 필터/정렬, 제조사 원가 vs OrcaRouter·OpenRouter·OpenCode 경유가 |
| `/calculator` | 월간 비용 계산기 — 요청 수·입출력 토큰·선호 에이전트 기준 모델×허브 최저가 추천 |
| `/compare` | 나란히 비교 — 최대 4개 허브·모델 비교표 |
| `/briefings` | 자동 브리핑 로그 — 가격 인하·신규 모델·수수료/한도 변경·종료 공지 |

## 로컬 실행

```bash
npm install
npm run dev            # 개발 서버
npm run validate:data  # Zod 스키마 + 참조 무결성 검증
npm test               # 단위 테스트 (스키마 화이트리스트·계산기·실패 격리·이상치 가드)
npm run build          # 정적 빌드 (dist/)
```

## 자동 운영 파이프라인

### 일일 동기화 — `.github/workflows/daily-sync.yml` (매일 00:00 UTC)

`scripts/sync.ts` 실행 순서:

1. **Tier 1 (공식 JSON API & GitHub Releases)**
   - OpenRouter `GET /api/v1/models` 카탈로그 직접 호출 → 기존 모델 단가 갱신, 기준 충족 신규 모델 자동 편입
   - `githubRepo`가 있는 허브의 최신 릴리즈 태그 조회
2. **Tier 2 (공식 문서 + LLM 구조화 추출)**
   - 화이트리스트 공식 문서 본문을 가져와 `GEMINI_API_KEY`가 있을 때만 Zod 스키마 기반 Structured Output으로 가격·한도 변경분 추출 (`DocPricingExtractionSchema`, 미확인 값은 `null`)
3. **신규 모델 자동 편입 & 구모델 정리**
   - 기준: 주요 제조사 모델 **또는** 입력 단가 `$1/1M` 이하 가성비 모델 **또는** 무료 티어(`:free`) 지원
   - 단종(Deprecated/Retired)이 공식 추출에서 확인되면 `retired` 전환 후보로 게이트에 적재
4. **실패 격리 & 이상치 가드**
   - 개별 소스 403/429/타임아웃 시 기존 데이터를 유지하고 실패 로그만 기록
   - 가격 50% 이상 급변 / 전체 항목 30% 이상 동시 변경 / retired 전환 시 자동 커밋 중단 → `reports/sync-report.json` + GitHub PR 생성
   - 일반 업데이트는 자동 커밋 → Cloudflare Pages 자동 재배포

로컬 확인:

```bash
npm run sync:dry-run       # 실제 네트워크로 수집하되 데이터는 쓰지 않음
npx tsx scripts/sync.ts --dry-run --offline   # 네트워크 없이 게이트 로직만 검증
```

### 주간 실측 감사 — `.github/workflows/weekly-audit.yml` (매주 월요일 02:00 UTC)

`scripts/audit.ts`가 전 모델의 가격·컨텍스트·최대출력을 OpenRouter·OrcaRouter·OpenCode Zen·SambaNova 공개 카탈로그와 일괄 대조해
실측과 다른 값만 자동 정정하고 PR로 올립니다(1클릭 병합 = 승인). 카탈로그에서 찾지 못한 모델은
자동 수정하지 않고 `reports/audit-report.json`에만 남습니다. 공식원가는 복수 카탈로그가 교차합치할 때만 갱신됩니다.

```bash
npm run audit        # 리포트만
npm run audit:fix    # 실측 정정까지 적용
```

### 주간 신규 발굴 — `.github/workflows/weekly-discover.yml` (매주 월요일 01:00 UTC)

`scripts/discover.ts`가 GitHub 토픽(`coding-agent`, `llm-gateway`, `model-router`) 급상승 프로젝트와
OpenRouter/OpenCode 공식 통합 문서의 GitHub 링크를 스캔해 `data/hubs.json`에 없는 후보를
`data/discovered-candidates.json`에 기록하고 GitHub PR로 생성합니다.
관리자가 Merge하면 다음 날부터 일일 동기화 대상에 자동 포함됩니다.

```bash
npm run discover:dry-run
```

## 데이터

| 파일 | 스키마 |
|---|---|
| `data/hubs.json` | `HubsDatasetSchema` |
| `data/models.json` | `ModelsDatasetSchema` |
| `data/briefings.json` | `BriefingsDatasetSchema` |
| `data/discovered-candidates.json` | `DiscoveredCandidateSchema[]` (주간 발굴 시 생성) |

초기 시드: OrcaRouter(0%), OpenRouter(누적 $10 → 1,000 RPD), OpenCode(MIT·Go $10), Kilo Code(원가+5%),
Gemini CLI(1,000 RPD), Google AI Studio($5 Prepay Tier 1), Cloudflare Workers AI(일 10K Neurons),
Groq / SambaNova / Cerebras, OpenClaw·Pi·Hermes(MIT BYOK), 주의 항목(GitHub Models 종료, Mistral Free 제한) /
Meta Muse Ember 1.1, GLM 5.3 Flash·5.4 Economy, Qwen3.8 Flash, DeepSeek V4.1 Flash, MiniMax M4,
OrcaCyber Qwen4 35B, Cohere Transcribe 2.0/Nano, Nano Banana 3 등.

## 배포 (GitHub Actions → Cloudflare Pages)

`main`에 push하면 `.github/workflows/deploy-cloudflare.yml`이
검증(`validate:data`)·테스트·빌드 후 Cloudflare Pages 프로젝트 `valuerate-ai`에 배포합니다.
일일 동기화 봇 커밋도 `workflow_dispatch`로 이 배포를 명시 트리거합니다.

필요한 GitHub 설정 (최초 1회):

```bash
# 1) Cloudflare 대시보드에서 Pages 배포용 API 토큰 생성
#    https://dash.cloudflare.com/profile/api-tokens
#    권한: Account · Cloudflare Pages · Edit
# 2) 저장소 시크릿/변수 등록
gh secret set CLOUDFLARE_API_TOKEN
gh variable set CLOUDFLARE_ACCOUNT_ID --body <cloudflare-account-id>
```

로컬에서 직접 배포할 수도 있습니다 (Wrangler 로그인 필요):

```bash
npm run build
npx wrangler pages deploy dist --project-name=valuerate-ai --branch=main
```

- 배포 URL: https://valuerate-ai.yunyun.page (Cloudflare Pages 기본: https://valuerate-ai.pages.dev)
- 프로젝트 설정: `wrangler.toml` (`pages_build_output_dir = dist`)

## 환경변수 (선택)

| 변수 | 용도 |
|---|---|
| `GITHUB_TOKEN` | GitHub Releases / Search API rate limit 상향 (워크플로 자동 주입) |
| `GEMINI_API_KEY` (또는 `GOOGLE_GENERATIVE_AI_API_KEY`) | Tier 2 LLM 구조화 추출 활성화 |
| `GEMINI_MODEL` | Tier 2 추출 모델 (기본 `gemini-2.5-flash`) |
