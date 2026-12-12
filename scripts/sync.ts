/**
 * ValueRate AI — 일일 동기화 파이프라인 (GitHub Actions daily-sync)
 *
 * Tier 1: 공식 JSON API (OpenRouter 카탈로그) + GitHub Releases (에이전트 하네스)
 * Tier 2: 화이트리스트 공식 문서 본문 + LLM Structured Output (선택적, 키 있을 때만)
 *
 * 안전장치:
 * - 개별 소스 실패(403/429/타임아웃)는 기존 데이터를 유지하고 실패 로그만 기록한다 (실패 격리).
 * - 가격 50% 이상 급변 / 전체 항목 30% 이상 동시 변경 / retired 전환 시
 *   자동 커밋을 중단하고(requiresReview) Diff 요약을 리포트 파일로 남긴다.
 * - 문서에서 확인되지 않은 수치는 추측하지 않고 null을 유지한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  BriefingsDatasetSchema,
  DocPricingExtractionSchema,
  HubsDatasetSchema,
  ModelsDatasetSchema,
  isFirstPartyUrl,
  type Briefing,
  type Hub,
  type Model,
} from '../shared/schema';
import { normalizeModelName } from './audit';
import { verifyEvidenceQuote } from '../shared/evidence';

export { normalizeEvidenceText, verifyEvidenceQuote } from '../shared/evidence';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface SourceFailure {
  source: string;
  url: string;
  error: string;
}

export interface PriceJump {
  modelId: string;
  field: 'inputPer1M' | 'outputPer1M';
  before: number;
  after: number;
  changePercent: number;
}

export interface SyncReport {
  dryRun: boolean;
  ranAt: string;
  failures: SourceFailure[];
  priceJumps: PriceJump[];
  retiredTransitions: string[];
  changedCount: number;
  totalCount: number;
  requiresReview: boolean;
  reviewReasons: string[];
  addedModelIds: string[];
  updatedModelIds: string[];
  updatedHubIds: string[];
  tier2Notes: string[];
}

export interface RunSyncOptions {
  dryRun?: boolean;
  offline?: boolean;
  fetchFn?: FetchFn;
  now?: Date;
  hubs?: Hub[];
  models?: Model[];
  briefings?: Briefing[];
  rootDir?: string;
  timeoutMs?: number;
}

const MAJOR_PROVIDERS = [
  'openai', 'anthropic', 'google', 'meta-llama', 'meta', 'deepseek', 'qwen',
  'z-ai', 'cohere', 'mistralai', 'mistral', 'minimax', 'x-ai',
];

/**
 * 독립 모델이 아닌 파생 변형 — 호출/과금/실행 모드만 다른 항목은 모델로 편입하지 않는다.
 * batch=배치 과금, free=무료 라우트, tee=TEE 실행, beta/extended=채널/노력 모드.
 * openrouter/free는 모델이 아닌 무료 모델 라우터이다.
 */
const DERIVATIVE_VARIANT_SUFFIXES = new Set(['batch', 'free', 'beta', 'extended', 'tee']);
const DERIVATIVE_VARIANT_IDS = new Set(['openrouter/free']);

export function isDerivativeVariant(apiModelId: string): boolean {
  if (DERIVATIVE_VARIANT_IDS.has(apiModelId)) return true;
  const idx = apiModelId.lastIndexOf(':');
  if (idx < 0) return false;
  return DERIVATIVE_VARIANT_SUFFIXES.has(apiModelId.slice(idx + 1).toLowerCase());
}

export function slugifyModelId(apiModelId: string): string {
  return apiModelId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function parseUsdPerToken(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  // OpenRouter는 토큰당 USD 문자열("$0.00000015")로 반환 → 1M 토큰 단가로 환산
  return Math.round(n * 1_000_000 * 1_000_000) / 1_000_000;
}

export interface OpenRouterCandidate {
  apiModelId: string;
  name: string;
  provider: string;
  contextWindow: number | null;
  inputPer1M: number | null;
  outputPer1M: number | null;
  modality: Model['modality'];
}

export function parseOpenRouterModels(payload: unknown): OpenRouterCandidate[] {
  const parsed = z
    .object({
      data: z.array(
        z.object({
          id: z.string(),
          name: z.string().optional(),
          context_length: z.number().nullable().optional(),
          pricing: z
            .object({
              prompt: z.union([z.string(), z.number()]).nullable().optional(),
              completion: z.union([z.string(), z.number()]).nullable().optional(),
            })
            .passthrough()
            .optional(),
          architecture: z.object({ modality: z.string().optional() }).passthrough().optional(),
        }).passthrough()
      ),
    })
    .safeParse(payload);
  if (!parsed.success) return [];

  return parsed.data.data.map((entry) => {
    // 모달리티는 출력 기준 + 오디오 전용 입력으로 판정한다.
    // (텍스트+이미지+오디오 입력 → 텍스트 출력 멀티모달 모델을 음성으로 오분류하지 않음)
    const modalityRaw = entry.architecture?.modality ?? '';
    const dashIdx = modalityRaw.lastIndexOf('-');
    const inputPart = dashIdx >= 0 ? modalityRaw.slice(0, dashIdx) : modalityRaw;
    const outputPart = dashIdx >= 0 ? modalityRaw.slice(dashIdx + 1) : '';
    const modality: Model['modality'] = outputPart.includes('audio')
      ? 'audio-stt-tts'
      : inputPart.includes('audio') && !inputPart.includes('text')
        ? 'audio-stt-tts'
        : outputPart.includes('image') || outputPart.includes('video')
          ? 'image-video'
          : 'text-coding';
    return {
      apiModelId: entry.id,
      name: entry.name ?? entry.id,
      provider: entry.id.split('/')[0] ?? 'unknown',
      contextWindow: entry.context_length ?? null,
      inputPer1M: parseUsdPerToken(entry.pricing?.prompt),
      outputPer1M: parseUsdPerToken(entry.pricing?.completion),
      modality,
    };
  });
}

/**
 * 신규 모델 자동 편입 기준:
 * 주요 제조사 모델이거나, 입력 단가 $1/1M 이하의 가성비 모델.
 * 파생 변형(:batch/:free/:tee 등)은 독립 모델이 아니므로 기준과 무관하게 편입하지 않는다.
 */
export function meetsAutoAddCriteria(c: OpenRouterCandidate): boolean {
  if (isDerivativeVariant(c.apiModelId)) return false;
  const providerLc = c.provider.toLowerCase();
  if (MAJOR_PROVIDERS.some((p) => providerLc.includes(p))) return true;
  if (c.inputPer1M !== null && c.inputPer1M <= 1) return true;
  return false;
}

export function detectPriceJumps(
  before: Model[],
  after: Model[]
): PriceJump[] {
  const beforeMap = new Map(before.map((m) => [m.id, m]));
  const jumps: PriceJump[] = [];
  // 공식가는 허브 카탈로그로 덮지 않으므로(분리 원칙), 급변 탐지는 OpenRouter 라우트 가격 기준으로 한다.
  const routePrice = (m: Model, field: 'inputPer1M' | 'outputPer1M'): number | null => {
    const route = m.hubPricing.find((r) => r.hubId === 'openrouter');
    return route ? route[field] : m.officialPricing[field];
  };
  for (const model of after) {
    const prev = beforeMap.get(model.id);
    if (!prev) continue;
    const fields = ['inputPer1M', 'outputPer1M'] as const;
    for (const field of fields) {
      const b = routePrice(prev, field);
      const a = routePrice(model, field);
      if (b === null || a === null || b === 0) continue;
      const changePercent = Math.abs(((a - b) / b) * 100);
      if (changePercent >= 50) {
        jumps.push({ modelId: model.id, field, before: b, after: a, changePercent });
      }
    }
  }
  return jumps;
}

export function detectRetiredTransitions(before: Model[], after: Model[]): string[] {
  const beforeMap = new Map(before.map((m) => [m.id, m]));
  return after
    .filter((m) => m.status === 'retired' && beforeMap.get(m.id)?.status !== 'retired')
    .map((m) => m.id);
}

export function evaluateReviewGate(params: {
  priceJumps: PriceJump[];
  retiredTransitions: string[];
  changedCount: number;
  totalCount: number;
}): { requiresReview: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (params.priceJumps.length > 0) {
    reasons.push(
      `가격 50% 이상 급변 ${params.priceJumps.length}건: ${params.priceJumps
        .map((j) => `${j.modelId}.${j.field} ${j.before}→${j.after} (${j.changePercent.toFixed(1)}%)`)
        .join(', ')}`
    );
  }
  if (params.totalCount > 0 && params.changedCount / params.totalCount > 0.3) {
    reasons.push(
      `전체 항목의 30% 이상 동시 변경: ${params.changedCount}/${params.totalCount}`
    );
  }
  if (params.retiredTransitions.length > 0) {
    reasons.push(`retired 전환 발생: ${params.retiredTransitions.join(', ')}`);
  }
  return { requiresReview: reasons.length > 0, reasons };
}

async function fetchIsolated(
  source: string,
  url: string,
  fetchFn: FetchFn,
  timeoutMs: number,
  headers?: Record<string, string>
): Promise<{ ok: true; response: Response } | { ok: false; failure: SourceFailure }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'ValueRateAI-Sync/1.0', ...(headers ?? {}) },
      });
      if (!response.ok) {
        return {
          ok: false,
          failure: { source, url, error: `HTTP ${response.status} ${response.statusText}` },
        };
      }
      return { ok: true, response };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      ok: false,
      failure: {
        source,
        url,
        error: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

function loadDatasets(rootDir: string) {
  const hubs = HubsDatasetSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, 'data/hubs.json'), 'utf-8'))
  );
  const models = ModelsDatasetSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, 'data/models.json'), 'utf-8'))
  );
  const briefings = BriefingsDatasetSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, 'data/briefings.json'), 'utf-8'))
  );
  return { hubs, models, briefings };
}

/**
 * Tier 2: 화이트리스트 공식 문서 본문을 가져와 LLM Structured Output으로
 * 가격·한도 변경분만 추출한다. 키가 없으면 문서 수집 가능 여부만 기록하고,
 * 어떤 경우에도 확인되지 않은 값을 채우지 않는다(null 유지).
 */
async function runTier2(
  hubs: Hub[],
  models: Model[],
  fetchFn: FetchFn,
  timeoutMs: number,
  failures: SourceFailure[],
  notes: string[]
): Promise<Map<string, z.infer<typeof DocPricingExtractionSchema>>> {
  const extractions = new Map<string, z.infer<typeof DocPricingExtractionSchema>>();
  // 처음 12개 고정 절단 대신 허브/모델 출처를 골고루 포함한다
  const hubUrls = hubs.flatMap((h) => h.sourceUrls);
  const modelUrls = models.flatMap((m) => m.sourceUrls);
  const docUrls = [...new Set([...hubUrls.slice(0, 6), ...modelUrls.slice(0, 6), ...hubUrls, ...modelUrls])]
    .filter(isFirstPartyUrl)
    .slice(0, 12);

  const apiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  let genAI: unknown = null;
  if (apiKey) {
    try {
      const mod = await import('@google/genai');
      genAI = new (mod as { GoogleGenAI: new (opts: { apiKey: string }) => unknown }).GoogleGenAI({
        apiKey,
      });
    } catch (err) {
      notes.push(`Tier2 LLM 클라이언트 로드 실패(격리): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  for (const url of docUrls) {
    const res = await fetchIsolated('tier2-doc', url, fetchFn, timeoutMs);
    if (!res.ok) {
      failures.push(res.failure);
      continue;
    }
    let text = '';
    try {
      const html = await res.response.text();
      text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .slice(0, 60000);
    } catch (err) {
      failures.push({ source: 'tier2-doc', url, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    if (!genAI) {
      notes.push(`Tier2 문서 수집 OK (LLM 미설정 — 추출 생략): ${url}`);
      continue;
    }
    try {
      const client = genAI as {
        models: {
          generateContent: (req: unknown) => Promise<{ text?: string }>;
        };
      };
      const prompt = [
        'You extract pricing facts from an official provider document.',
        'Return ONLY JSON matching this shape:',
        '{"tokenMarkupPercent":number|null,"topupFeePercent":number|null,"topupFixedFeeUsd":number|null,"subscriptionMonthlyUsd":number|null,"freeTierSummary":string|null,"unlockBenefitSummary":string|null,"isDeprecatedOrRetired":boolean,"evidenceQuote":string|null}',
        'Use null for anything not explicitly stated. Never guess. Include an evidenceQuote for any non-null value.',
        `Document URL: ${url}`,
        text,
      ].join('\n');
      const result = await client.models.generateContent({
        model: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      const raw = result.text ?? '';
      const parsed = DocPricingExtractionSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        // 근거 인용이 원문에 실제로 있는지 검증한다 (LLM 날조/인젝션 인용 차단).
        // HTML 엔티티·공백·구두점 차이는 정규화로 흡수한다.
        const quoteVerified = verifyEvidenceQuote(text, parsed.data.evidenceQuote);
        const hasAnyValue =
          parsed.data.tokenMarkupPercent !== null ||
          parsed.data.topupFeePercent !== null ||
          parsed.data.subscriptionMonthlyUsd !== null ||
          parsed.data.isDeprecatedOrRetired;
        if (hasAnyValue && !quoteVerified) {
          notes.push(`Tier2 근거 인용 미검증으로 폐기: ${url}`);
        } else {
          extractions.set(url, parsed.data);
        }
      } else {
        notes.push(`Tier2 추출 스키마 검증 실패(격리): ${url}`);
      }
    } catch (err) {
      failures.push({
        source: 'tier2-llm',
        url,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return extractions;
}

export async function runSync(options: RunSyncOptions = {}): Promise<{
  report: SyncReport;
  hubs: Hub[];
  models: Model[];
  briefings: Briefing[];
}> {
  const dryRun = options.dryRun ?? false;
  const offline = options.offline ?? false;
  const fetchFn: FetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 15000;
  const now = options.now ?? new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const rootDir = options.rootDir ?? process.cwd();

  const loaded = options.hubs && options.models && options.briefings
    ? { hubs: options.hubs, models: options.models, briefings: options.briefings }
    : loadDatasets(rootDir);

  // 깊은 복제본에서 작업한다 (실패 시 원본 무변경 = 실패 격리)
  const hubs: Hub[] = JSON.parse(JSON.stringify(loaded.hubs));
  const models: Model[] = JSON.parse(JSON.stringify(loaded.models));
  const briefings: Briefing[] = JSON.parse(JSON.stringify(loaded.briefings));

  const failures: SourceFailure[] = [];
  const tier2Notes: string[] = [];
  const addedModelIds: string[] = [];
  const updatedModelIds: string[] = [];
  const updatedHubIds: string[] = [];
  const newBriefings: Briefing[] = [];

  if (offline) {
    tier2Notes.push('오프라인 모드: 네트워크 소스를 모두 건너뜁니다.');
  } else {
    // ---------- Tier 1-A: OpenRouter 공식 카탈로그 ----------
    const orRes = await fetchIsolated(
      'tier1-openrouter-catalog',
      'https://openrouter.ai/api/v1/models',
      fetchFn,
      timeoutMs
    );
    if (orRes.ok) {
      let payload: unknown = null;
      try {
        payload = await orRes.response.json();
      } catch (err) {
        failures.push({
          source: 'tier1-openrouter-catalog',
          url: 'https://openrouter.ai/api/v1/models',
          error: err instanceof Error ? err.message : String(err),
        });
      }
      if (payload) {
        const candidates = parseOpenRouterModels(payload);
        const byApiId = new Map(models.map((m) => [m.apiModelId, m]));
        const bySlug = new Map(models.map((m) => [m.id, m]));
        // 이름 정규화 폴백: API ID가 틀려 있어도(싯드 오류) 이름으로 매칭해 조용히 낡은 값이 남지 않게 한다.
        // 동명 충돌 시 첫 모델을 유지한다 (뒤 모델이 앞 모델을 덮어쓰지 않음).
        const byName = new Map<string, Model>();
        for (const m of models) {
          const key = normalizeModelName(m.name, m.provider);
          if (!byName.has(key)) byName.set(key, m);
        }

        for (const candidate of candidates) {
          if (candidate.inputPer1M === null && candidate.outputPer1M === null) continue;
          // 파생 변형은 신규 편입도, 이름 매칭을 통한 베이스 모델 라우트 덮어쓰기도 하지 않는다.
          // 단, 큐레이션 모델의 api id와 정확히 일치하는 변형(예: meta/muse-ember-1.1:free)은 갱신 경로를 유지한다
          if (isDerivativeVariant(candidate.apiModelId) && !byApiId.has(candidate.apiModelId)) continue;
          const nameMatch = byName.get(normalizeModelName(candidate.name, candidate.provider));
          // 이름 매칭은 제공자 첫 토큰이 같을 때만 신뢰한다 (동명 타사 모델 오매칭 방지)
          const providerHead = (s: string) =>
            normalizeModelName(s).split(' ')[0] ?? s.toLowerCase();
          const nameMatchTrusted =
            nameMatch && providerHead(candidate.provider) === providerHead(nameMatch.provider)
              ? nameMatch
              : undefined;
          const existing =
            byApiId.get(candidate.apiModelId) ??
            bySlug.get(slugifyModelId(candidate.apiModelId)) ??
            nameMatchTrusted;
          if (existing) {
            // 분리 원칙: 카탈로그 가격은 허브 라우트만 갱신한다. 공식원가(officialPricing)는 건드리지 않는다.
            let route = existing.hubPricing.find((r) => r.hubId === 'openrouter');
            if (!route) {
              route = {
                hubId: 'openrouter',
                inputPer1M: null,
                outputPer1M: null,
                freeTierAvailable: candidate.apiModelId.endsWith(':free'),
                available: false,
                note: null,
              };
              existing.hubPricing.push(route);
            }
            const beforeIn = route.inputPer1M;
            const beforeOut = route.outputPer1M;
            const changed =
              beforeIn !== candidate.inputPer1M || beforeOut !== candidate.outputPer1M;
            if (changed && existing.status !== 'retired') {
              const isDrop =
                candidate.inputPer1M !== null &&
                beforeIn !== null &&
                candidate.inputPer1M < beforeIn;
              route.inputPer1M = candidate.inputPer1M;
              route.outputPer1M = candidate.outputPer1M;
              route.available = true;
              if (candidate.contextWindow !== null) {
                existing.contextWindow = candidate.contextWindow;
              }
              existing.lastVerifiedAt = nowIso;
              updatedModelIds.push(existing.id);
              newBriefings.push({
                // 모델 id에는 '.'가 포함될 수 있다 (예: glm-5.3-flash) — briefing id는 스키마 패턴(^[a-z0-9-]+$)을 지켜야 하므로 slugify한다
                id: `brief-${nowIso.slice(0, 10)}-${slugifyModelId(existing.id)}-price`,
                date: nowIso.slice(0, 10),
                detectedAt: nowIso,
                type: isDrop ? 'price-drop' : 'hub-policy',
                severity: 'info',
                title: `${existing.name} OpenRouter 경유 단가 변경 감지`,
                summary: `공식 카탈로그 동기화로 ${existing.name}의 OpenRouter 경유 단가가 $${beforeIn ?? 'null'}/$${beforeOut ?? 'null'}에서 $${candidate.inputPer1M ?? 'null'}/$${candidate.outputPer1M ?? 'null'} (입력/출력, 1M 기준)로 갱신되었습니다.`,
                relatedHubIds: ['openrouter'],
                relatedModelIds: [existing.id],
                metricsDelta: {
                  label: 'Input / Output 1M 단가',
                  before: `$${beforeIn ?? 'null'} / $${beforeOut ?? 'null'}`,
                  after: `$${candidate.inputPer1M ?? 'null'} / $${candidate.outputPer1M ?? 'null'}`,
                },
                verifiedBy: 'tier1-api',
                sourceUrls: ['https://openrouter.ai/api/v1/models'],
              });
            }
          } else if (meetsAutoAddCriteria(candidate) && candidate.inputPer1M !== null) {
            const slug = slugifyModelId(candidate.apiModelId.replace(/:free$/, ''));
            if (models.some((m) => m.id === slug)) continue;
            const newModel: Model = {
              id: slug,
              apiModelId: candidate.apiModelId,
              name: candidate.name,
              provider: candidate.provider,
              modality: candidate.modality,
              status: 'active',
              contextWindow: candidate.contextWindow,
              maxOutputTokens: null,
              officialPricing: {
                // 허브 카탈로그 가격은 공식가와 분리한다 (제조사 공식 단가는 Tier2/수동 검증 전까지 null)
                inputPer1M: null,
                outputPer1M: null,
                cachedInputPer1M: null,
                unitNote: '제조사 공식 단가 미검증 (Tier 1 자동 편입) — 경유가는 hubPricing 참조',
              },
              hubPricing: [
                {
                  hubId: 'openrouter',
                  inputPer1M: candidate.inputPer1M,
                  outputPer1M: candidate.outputPer1M,
                  freeTierAvailable: candidate.apiModelId.endsWith(':free'),
                  available: true,
                  note: '토큰 마크업 0% · 충전 시 결제 수수료 별도',
                },
              ],
              highlights: ['자동 편입 (Tier 1 API)', candidate.modality === 'text-coding' ? 'API 카탈로그 등재' : candidate.modality],
              summary: `${candidate.provider}의 ${candidate.name}. OpenRouter 공식 카탈로그에서 자동 편입되었습니다.`,
              cautionReason: null,
              sourceUrls: ['https://openrouter.ai/api/v1/models'],
              lastVerifiedAt: nowIso,
            };
            const validated = ModelsDatasetSchema.parse([newModel]);
            models.push(validated[0]);
            addedModelIds.push(slug);
            // 공식가가 null인 자동 편입 스텁은 개별 브리핑을 만들지 않는다 (피드 도배 방지).
            // 브리핑은 기존 모델의 가격/스펙 변경이나 실제 큐레이션 변경 위주로만 발행한다
            if (newModel.officialPricing.inputPer1M !== null || newModel.officialPricing.outputPer1M !== null) {
              newBriefings.push({
                id: `brief-${nowIso.slice(0, 10)}-${slug}-new`,
                date: nowIso.slice(0, 10),
                detectedAt: nowIso,
                type: 'new-model',
                severity: 'signal',
                title: `신규 모델 자동 편입: ${candidate.name} ($${candidate.inputPer1M} / $${candidate.outputPer1M} per 1M)`,
                summary: `공식 API 카탈로그 동기화로 ${candidate.name}이(가) 기준(주요 제조사 또는 입력 $1/1M 이하)을 충족해 자동 편입되었습니다.`,
                relatedHubIds: ['openrouter'],
                relatedModelIds: [slug],
                metricsDelta: {
                  label: 'Input / Output 1M 단가',
                  before: null,
                  after: `$${candidate.inputPer1M} / $${candidate.outputPer1M}`,
                },
                verifiedBy: 'tier1-api',
                sourceUrls: ['https://openrouter.ai/api/v1/models'],
              });
            }
          }
        }
      }
    } else {
      failures.push(orRes.failure);
    }

    // ---------- Tier 1-B: GitHub Releases (에이전트 하네스 최신 릴리즈 태그) ----------
    const ghHeaders: Record<string, string> = { Accept: 'application/vnd.github+json' };
    if (process.env.GITHUB_TOKEN) ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    for (const hub of hubs) {
      if (!hub.githubRepo) continue;
      const url = `https://api.github.com/repos/${hub.githubRepo}/releases/latest`;
      const res = await fetchIsolated(`tier1-github-release:${hub.id}`, url, fetchFn, timeoutMs, ghHeaders);
      if (!res.ok) {
        failures.push(res.failure);
        continue;
      }
      try {
        const payload = (await res.response.json()) as { tag_name?: string };
        if (payload.tag_name && payload.tag_name !== hub.latestReleaseTag) {
          hub.latestReleaseTag = payload.tag_name;
          hub.lastVerifiedAt = nowIso;
          updatedHubIds.push(hub.id);
        }
      } catch (err) {
        failures.push({
          source: `tier1-github-release:${hub.id}`,
          url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ---------- Tier 2: 공식 문서 + LLM 구조화 추출 ----------
    const extractions = await runTier2(hubs, models, fetchFn, timeoutMs, failures, tier2Notes);
    for (const [url, extraction] of extractions) {
      if (!extraction.isDeprecatedOrRetired) continue;
      for (const hub of hubs) {
        if (hub.sourceUrls.includes(url) && hub.status !== 'retired') {
          hub.status = 'retired';
          tier2Notes.push(`retired 전환 후보 감지 (수동 확인 게이트): ${hub.id} via ${url}`);
        }
      }
    }
  }

  // ---------- 이상치 가드 ----------
  const beforeModels = loaded.models;
  const priceJumps = detectPriceJumps(beforeModels, models);
  const retiredTransitions = [
    ...detectRetiredTransitions(beforeModels, models),
    ...hubs
      .filter((h) => h.status === 'retired' && loaded.hubs.find((x) => x.id === h.id)?.status !== 'retired')
      .map((h) => `hub:${h.id}`),
  ];
  const changedTotal = new Set([...addedModelIds, ...updatedModelIds, ...updatedHubIds]).size;
  const totalCount = beforeModels.length + loaded.hubs.length;
  const gate = evaluateReviewGate({
    priceJumps,
    retiredTransitions,
    changedCount: changedTotal,
    totalCount,
  });

  const report: SyncReport = {
    dryRun,
    ranAt: nowIso,
    failures,
    priceJumps,
    retiredTransitions,
    changedCount: changedTotal,
    totalCount,
    requiresReview: gate.requiresReview,
    reviewReasons: gate.reasons,
    addedModelIds,
    updatedModelIds,
    updatedHubIds,
    tier2Notes,
  };

  // ---------- 반영 ----------
  // 게이트가 발동해도 후보 데이터를 디스크에 남긴다 (워크플로가 PR diff를 만들 수 있게).
  // 자동 커밋은 게이트 통과 시에만 워크플로가 수행한다.
  const finalBriefings = [...newBriefings, ...briefings];
  // 반영 전에 스키마 검증을 통과시켜야 한다 — 위반한 스냅샷이 PR/자동 커밋으로 나가지 않도록 게이트에서 차단한다
  HubsDatasetSchema.parse(hubs);
  ModelsDatasetSchema.parse(models);
  BriefingsDatasetSchema.parse(finalBriefings);
  if (!dryRun) {
    mkdirSync(resolve(rootDir, 'data'), { recursive: true });
    writeFileSync(resolve(rootDir, 'data/hubs.json'), `${JSON.stringify(hubs, null, 2)}\n`, 'utf-8');
    writeFileSync(resolve(rootDir, 'data/models.json'), `${JSON.stringify(models, null, 2)}\n`, 'utf-8');
    writeFileSync(
      resolve(rootDir, 'data/briefings.json'),
      `${JSON.stringify(finalBriefings, null, 2)}\n`,
      'utf-8'
    );
  }

  return { report, hubs, models, briefings: finalBriefings };
}

const isMain =
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('sync.ts') ||
  process.argv[1]?.endsWith('sync.js');

if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const offline = args.includes('--offline');
  const { report } = await runSync({ dryRun, offline });
  const summary = {
    ...report,
    failures: report.failures.slice(0, 20),
    failuresTotal: report.failures.length,
  };
  console.log(JSON.stringify(summary, null, 2));

  // 리뷰 게이트: 리포트 파일 + GitHub Actions output으로 신호 전달
  mkdirSync(resolve(process.cwd(), 'reports'), { recursive: true });
  writeFileSync(
    resolve(process.cwd(), 'reports/sync-report.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf-8'
  );
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(
      process.env.GITHUB_OUTPUT,
      `requires_review=${report.requiresReview}\nchanged_count=${report.changedCount}\nfailures=${report.failures.length}\n`,
      { encoding: 'utf-8', flag: 'a' }
    );
  }
  if (report.requiresReview && !dryRun) {
    console.error('[REVIEW REQUIRED] 이상치 가드로 자동 커밋을 중단합니다. reports/sync-report.json 확인 후 PR로 처리하세요.');
    process.exitCode = 2;
  }
}
