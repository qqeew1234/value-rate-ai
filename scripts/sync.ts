/**
 * ValueRate AI — 일일 동기화 파이프라인 (GitHub Actions daily-sync)
 *
 * Tier 1: 제조사 공식 모델 단가·컨텍스트·단종 여부 (공식 모델 카탈로그/문서)
 * Tier 2: 화이트리스트 공식 /pricing 및 한도 안내 페이지 → LLM Structured Output으로
 *         구독 요금제(PlanSchema) 검증·갱신
 *
 * 안전장치:
 * - 개별 소스 실패(403/429/타임아웃)는 기존 데이터를 유지하고 실패 로그만 기록한다 (실패 격리).
 * - 가격 50% 이상 급변 / 전체 항목 30% 이상 동시 변경 / retired 전환 / 구독료·한도 급변 시
 *   자동 커밋을 중단하고(requiresReview) Diff 요약을 리포트 파일로 남긴다.
 * - 문서에서 확인되지 않은 수치는 추측하지 않고 null을 유지한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  BriefingsDatasetSchema,
  ModelsDatasetSchema,
  PlansDatasetSchema,
  PlanDocExtractionSchema,
  isFirstPartyUrl,
  type Briefing,
  type Model,
  type Plan,
} from '../shared/schema';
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
  field: 'inputPer1M' | 'outputPer1M' | 'cachedInputPer1M';
  before: number;
  after: number;
  changePercent: number;
}

export interface PlanPriceJump {
  planId: string;
  before: number;
  after: number;
  changePercent: number;
}

export interface SyncReport {
  dryRun: boolean;
  ranAt: string;
  failures: SourceFailure[];
  priceJumps: PriceJump[];
  planPriceJumps: PlanPriceJump[];
  quotaChanges: string[];
  retiredTransitions: string[];
  changedCount: number;
  totalCount: number;
  requiresReview: boolean;
  reviewReasons: string[];
  addedModelIds: string[];
  updatedModelIds: string[];
  updatedPlanIds: string[];
  tier2Notes: string[];
}

export interface RunSyncOptions {
  dryRun?: boolean;
  offline?: boolean;
  fetchFn?: FetchFn;
  now?: Date;
  plans?: Plan[];
  models?: Model[];
  briefings?: Briefing[];
  rootDir?: string;
  timeoutMs?: number;
}

/**
 * Tier 2: 화이트리스트 공식 요금제·한도 문서 본문을 가져와 LLM Structured Output으로
 * 구독료·한도 변경분만 추출한다. 키가 없으면 문서 수집 가능 여부만 기록하고,
 * 어떤 경우에도 확인되지 않은 값을 채우지 않는다(null 유지).
 */
/**
 * Tier 1: 제조사 공식 모델 단가·컨텍스트·단종 여부 (공식 가격 문서 + LLM 구조화 추출)
 */
const ModelDocExtractionSchema = z.object({
  results: z.array(
    z.object({
      modelId: z.string(),
      inputPer1M: z.number().min(0).nullable(),
      cachedInputPer1M: z.number().min(0).nullable(),
      outputPer1M: z.number().min(0).nullable(),
      contextWindow: z.number().int().nullable(),
      maxOutputTokens: z.number().int().nullable(),
      isDeprecatedOrRetired: z.boolean(),
      evidenceQuote: z.string().nullable(),
    }).passthrough()
  ),
});

/**
 * Artificial Analysis 공식 Data API 수집 (벤치마크 + 주요 모델 공식 단가)
 */
const AA_URL = 'https://artificialanalysis.ai/api/v2/language/models';

function pickNumber(entry: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = entry[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    if (typeof v === 'string') {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  return null;
}

function clampScore(v: number | null): number | null {
  if (v === null) return null;
  return Math.min(100, Math.max(0, v));
}

async function runArtificialAnalysis(
  models: Model[],
  fetchFn: FetchFn,
  timeoutMs: number,
  failures: SourceFailure[],
  notes: string[],
  nowIso: string,
  addedModelIds: string[],
  updatedModelIds: string[]
): Promise<void> {
  const res = await fetchIsolated('tier1-artificialanalysis', AA_URL, fetchFn, timeoutMs, {
    Accept: 'application/json',
  });
  if (!res.ok) {
    failures.push(res.failure);
    return;
  }
  let payload: unknown;
  try {
    payload = await res.response.json();
  } catch (err) {
    failures.push({
      source: 'tier1-artificialanalysis',
      url: AA_URL,
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }
  const list = Array.isArray(payload) ? payload : Array.isArray((payload as { data?: unknown })?.data) ? (payload as { data: unknown[] }).data : null;
  if (!list) {
    notes.push('Artificial Analysis 응답 구조 미인식 (격리)');
    return;
  }
  const byKey = new Map<string, Model>();
  for (const m of models) byKey.set(m.id, m);
  const nameIndex = new Map<string, Model>();
  for (const m of models) {
    const key = m.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    if (!nameIndex.has(key)) nameIndex.set(key, m);
  }
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    const nameRaw = String(entry.name ?? entry.model_name ?? entry.id ?? '');
    if (!nameRaw) continue;
    const providerRaw = String(entry.provider ?? entry.organization ?? entry.vendor ?? '');
    const input = pickNumber(entry.pricing as Record<string, unknown> ?? {}, ['input', 'input_per_million', 'input_price_per_million', 'prompt']);
    const cached = pickNumber(entry.pricing as Record<string, unknown> ?? {}, ['cached_input', 'input_cache_read', 'cached']);
    const output = pickNumber(entry.pricing as Record<string, unknown> ?? {}, ['output', 'output_per_million', 'output_price_per_million', 'completion']);
    const benchGeneral = clampScore(pickNumber(entry, ['intelligence_index', 'intelligence', 'general_score']));
    const benchCoding = clampScore(pickNumber(entry, ['coding_index', 'coding_score']));
    const benchReasoning = clampScore(pickNumber(entry, ['reasoning_index', 'reasoning_score']));
    const major = /openai|anthropic|x-?ai|google|meta|deepseek|qwen|z\.?ai|mistral|cohere/i.test(providerRaw + ' ' + nameRaw);
    const existing =
      byKey.get(nameRaw.toLowerCase().replace(/[^a-z0-9]+/g, '-')) ??
      nameIndex.get(nameRaw.toLowerCase().replace(/[^a-z0-9]+/g, ' '));
    if (existing) {
      let changed = false;
      if (input !== null && existing.officialPricing.inputPer1M === null) {
        existing.officialPricing.inputPer1M = input;
        changed = true;
      }
      if (cached !== null && existing.officialPricing.cachedInputPer1M === null) {
        existing.officialPricing.cachedInputPer1M = cached;
        changed = true;
      }
      if (output !== null && existing.officialPricing.outputPer1M === null) {
        existing.officialPricing.outputPer1M = output;
        changed = true;
      }
      if (benchGeneral !== null && existing.benchmarks.general === null) {
        existing.benchmarks.general = benchGeneral;
        changed = true;
      }
      if (benchCoding !== null && existing.benchmarks.coding === null) {
        existing.benchmarks.coding = benchCoding;
        changed = true;
      }
      if (benchReasoning !== null && existing.benchmarks.reasoning === null) {
        existing.benchmarks.reasoning = benchReasoning;
        changed = true;
      }
      if (existing.benchmarks.sourceUrl === null) {
        existing.benchmarks.sourceUrl = AA_URL;
        changed = true;
      }
      if (changed) {
        existing.lastVerifiedAt = nowIso;
        if (!updatedModelIds.includes(existing.id)) updatedModelIds.push(existing.id);
      }
    } else if (major && (input !== null || output !== null)) {
      const slug = nameRaw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      if (!slug || models.some((m) => m.id === slug)) continue;
      const newModel: Model = {
        id: slug,
        apiModelId: nameRaw,
        name: nameRaw,
        provider: providerRaw || 'unknown',
        modality: 'text',
        status: 'active',
        performanceTier: 'balanced',
        isReasoning: false,
        benchmarks: {
          general: benchGeneral,
          coding: benchCoding,
          reasoning: benchReasoning,
          sourceUrl: AA_URL,
        },
        contextWindow: null,
        maxOutputTokens: null,
        officialPricing: {
          inputPer1M: input,
          outputPer1M: output,
          cachedInputPer1M: cached,
          longContextThreshold: null,
          batchDiscountPercent: null,
          unitNote: 'Artificial Analysis 공식 Data API 동기화 단가',
        },
        highlights: ['공식 Data API 동기화'],
        summary: `${providerRaw}의 ${nameRaw}. Artificial Analysis 공식 Data API에서 동기화되었습니다.`,
        cautionReason: null,
        sourceUrls: [AA_URL],
        lastVerifiedAt: nowIso,
      };
      const validated = ModelsDatasetSchema.parse([newModel]);
      models.push(validated[0]);
      if (!addedModelIds.includes(slug)) addedModelIds.push(slug);
    }
  }
  notes.push(`Artificial Analysis Data API 수집 완료 (항목 ${list.length}개)`);
}

async function runTier1Models(
  models: Model[],
  fetchFn: FetchFn,
  timeoutMs: number,
  failures: SourceFailure[],
  notes: string[],
  nowIso: string,
  updatedModelIds: string[]
): Promise<void> {
  const modelUrls = [...new Set(models.flatMap((m) => m.sourceUrls))]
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
      notes.push(`Tier1 LLM 클라이언트 로드 실패(격리): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const url of modelUrls) {
    const res = await fetchIsolated('tier1-doc', url, fetchFn, timeoutMs);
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
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .slice(0, 60000);
    } catch (err) {
      failures.push({ source: 'tier1-doc', url, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    if (!genAI) {
      notes.push(`Tier1 문서 수집 OK (LLM 미설정 — 추출 생략): ${url}`);
      continue;
    }
    try {
      const client = genAI as { models: { generateContent: (req: unknown) => Promise<{ text?: string }> } };
      const prompt = [
        'You extract per-1M-token USD pricing facts from an official model pricing document.',
        'Return ONLY JSON matching: {"results":[{"modelId":"...","inputPer1M":number|null,"cachedInputPer1M":number|null,"outputPer1M":number|null,"contextWindow":number|null,"maxOutputTokens":number|null,"isDeprecatedOrRetired":boolean,"evidenceQuote":string|null}]}',
        'Use null for anything not explicitly stated. Never guess. Include an evidenceQuote for any non-null value.',
        `Document URL: ${url}`,
        text,
      ].join('\n');
      const result = await client.models.generateContent({
        model: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      const parsed = ModelDocExtractionSchema.safeParse(JSON.parse(result.text ?? ''));
      if (!parsed.success) {
        notes.push(`Tier1 추출 스키마 검증 실패(격리): ${url}`);
        continue;
      }
      for (const entry of parsed.data.results) {
        if (!entry.evidenceQuote || !verifyEvidenceQuote(text, entry.evidenceQuote)) continue;
        const target = models.find((m) => m.id === entry.modelId || m.apiModelId === entry.modelId);
        if (!target) continue;
        const p = target.officialPricing;
        let changed = false;
        if (entry.inputPer1M !== null && entry.inputPer1M !== p.inputPer1M) {
          p.inputPer1M = entry.inputPer1M;
          changed = true;
        }
        if (entry.cachedInputPer1M !== null && entry.cachedInputPer1M !== p.cachedInputPer1M) {
          p.cachedInputPer1M = entry.cachedInputPer1M;
          changed = true;
        }
        if (entry.outputPer1M !== null && entry.outputPer1M !== p.outputPer1M) {
          p.outputPer1M = entry.outputPer1M;
          changed = true;
        }
        if (entry.contextWindow !== null && entry.contextWindow !== target.contextWindow) {
          target.contextWindow = entry.contextWindow;
          changed = true;
        }
        if (entry.isDeprecatedOrRetired && target.status !== 'retired') {
          target.status = 'retired';
          target.cautionReason = target.cautionReason ?? '공식 문서 단종 확인 (Tier 1)';
          changed = true;
        }
        if (changed) {
          target.lastVerifiedAt = nowIso;
          if (!updatedModelIds.includes(target.id)) updatedModelIds.push(target.id);
        }
      }
    } catch (err) {
      failures.push({ source: 'tier1-llm', url, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

async function runTier2Plans(
  plans: Plan[],
  fetchFn: FetchFn,
  timeoutMs: number,
  failures: SourceFailure[],
  notes: string[]
): Promise<Map<string, z.infer<typeof PlanDocExtractionSchema>>> {
  const extractions = new Map<string, z.infer<typeof PlanDocExtractionSchema>>();
  const planUrls = plans.flatMap((p) => p.sourceUrls);
  const docUrls = [...new Set(planUrls.slice(0, 12))]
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
        'You extract subscription plan pricing facts from an official provider pricing page.',
        'Return ONLY JSON matching this shape:',
        '{"monthlyPriceUsd":number|null,"annualMonthlyPriceUsd":number|null,"quotaSummary":string|null,"overagePolicy":string|null,"isDeprecatedOrRetired":boolean,"evidenceQuote":string|null}',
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
      const parsed = PlanDocExtractionSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        const quoteVerified = verifyEvidenceQuote(text, parsed.data.evidenceQuote);
        const hasAnyValue =
          parsed.data.monthlyPriceUsd !== null ||
          parsed.data.annualMonthlyPriceUsd !== null ||
          parsed.data.quotaSummary !== null ||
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
  const plans = PlansDatasetSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, 'data/plans.json'), 'utf-8'))
  );
  const models = ModelsDatasetSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, 'data/models.json'), 'utf-8'))
  );
  const briefings = BriefingsDatasetSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, 'data/briefings.json'), 'utf-8'))
  );
  return { plans, models, briefings };
}

export function detectPriceJumps(before: Model[], after: Model[]): PriceJump[] {
  const beforeMap = new Map(before.map((m) => [m.id, m]));
  const jumps: PriceJump[] = [];
  for (const model of after) {
    const prev = beforeMap.get(model.id);
    if (!prev) continue;
    const fields = ['inputPer1M', 'outputPer1M', 'cachedInputPer1M'] as const;
    for (const field of fields) {
      const b = prev.officialPricing[field];
      const a = model.officialPricing[field];
      if (b === null || a === null || b === 0) continue;
      const changePercent = Math.abs(((a - b) / b) * 100);
      if (changePercent >= 50) {
        jumps.push({ modelId: model.id, field, before: b, after: a, changePercent });
      }
    }
  }
  return jumps;
}

export function detectPlanPriceJumps(before: Plan[], after: Plan[]): PlanPriceJump[] {
  const beforeMap = new Map(before.map((p) => [p.id, p]));
  const jumps: PlanPriceJump[] = [];
  for (const plan of after) {
    const prev = beforeMap.get(plan.id);
    if (!prev) continue;
    const b = prev.monthlyPriceUsd;
    const a = plan.monthlyPriceUsd;
    if (b === 0) continue;
    const changePercent = Math.abs(((a - b) / b) * 100);
    if (changePercent >= 50) {
      jumps.push({ planId: plan.id, before: b, after: a, changePercent });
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
  planPriceJumps: PlanPriceJump[];
  quotaChanges: string[];
  retiredTransitions: string[];
  changedCount: number;
  totalCount: number;
}): { requiresReview: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (params.priceJumps.length > 0) {
    reasons.push(
      `모델 가격 50% 이상 급변 ${params.priceJumps.length}건: ${params.priceJumps
        .map((j) => `${j.modelId}.${j.field} ${j.before}→${j.after} (${j.changePercent.toFixed(1)}%)`)
        .join(', ')}`
    );
  }
  if (params.planPriceJumps.length > 0) {
    reasons.push(
      `구독료 50% 이상 급변 ${params.planPriceJumps.length}건: ${params.planPriceJumps
        .map((j) => `${j.planId} ${j.before}→${j.after} (${j.changePercent.toFixed(1)}%)`)
        .join(', ')}`
    );
  }
  if (params.quotaChanges.length > 0) {
    reasons.push(`공식 한도 변경 감지: ${params.quotaChanges.join(', ')}`);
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

export async function runSync(options: RunSyncOptions = {}): Promise<{
  report: SyncReport;
  plans: Plan[];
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

  const loaded =
    options.plans && options.models && options.briefings
      ? { plans: options.plans, models: options.models, briefings: options.briefings }
      : loadDatasets(rootDir);

  const plans: Plan[] = JSON.parse(JSON.stringify(loaded.plans));
  const models: Model[] = JSON.parse(JSON.stringify(loaded.models));
  const briefings: Briefing[] = JSON.parse(JSON.stringify(loaded.briefings));

  const failures: SourceFailure[] = [];
  const tier2Notes: string[] = [];
  const addedModelIds: string[] = [];
  const updatedModelIds: string[] = [];
  const updatedPlanIds: string[] = [];
  const quotaChanges: string[] = [];
  const newBriefings: Briefing[] = [];

  if (offline) {
    tier2Notes.push('오프라인 모드: 네트워크 소스를 모두 건너뜁니다.');
  } else {
    // ---------- Tier 1-A: Artificial Analysis 공식 Data API ----------
    await runArtificialAnalysis(
      models,
      fetchFn,
      timeoutMs,
      failures,
      tier2Notes,
      nowIso,
      addedModelIds,
      updatedModelIds
    );

    // ---------- Tier 1: 제조사 공식 모델 단가·컨텍스트·단종 ----------
    await runTier1Models(models, fetchFn, timeoutMs, failures, tier2Notes, nowIso, updatedModelIds);

    // ---------- Tier 2: 구독 요금제 공식 문서 ----------
    const extractions = await runTier2Plans(plans, fetchFn, timeoutMs, failures, tier2Notes);
    const nowDate = nowIso.slice(0, 10);
    for (const [url, extraction] of extractions) {
      if (extraction.isDeprecatedOrRetired) {
        for (const plan of plans) {
          if (plan.sourceUrls.includes(url) && plan.status !== 'retired') {
            plan.status = 'retired';
            plan.cautionReason = plan.cautionReason ?? '공식 문서 단종 확인 (Tier 2)';
            plan.lastVerifiedAt = nowIso;
            updatedPlanIds.push(plan.id);
            tier2Notes.push(`retired 전환 후보 감지 (수동 확인 게이트): ${plan.id} via ${url}`);
            newBriefings.push({
              id: `brief-${nowDate}-${plan.id}-retire`,
              date: nowDate,
              detectedAt: nowIso,
              type: 'deprecation',
              severity: 'caution',
              title: `${plan.vendor} ${plan.name} 요금제 종료 감지`,
              summary: `공식 문서 구조화 추출로 ${plan.vendor} ${plan.name}의 단종이 확인되어 상태를 retired로 전환했습니다.`,
              relatedPlanIds: [plan.id],
              relatedModelIds: [],
              metricsDelta: {
                label: '플랜 운영 상태',
                before: 'active',
                after: 'retired',
              },
              verifiedBy: 'tier2-llm-doc',
              sourceUrls: [url],
            });
          }
        }
        continue;
      }
      if (extraction.monthlyPriceUsd !== null || extraction.annualMonthlyPriceUsd !== null || extraction.quotaSummary !== null) {
        for (const plan of plans) {
          if (!plan.sourceUrls.includes(url)) continue;
          const before = plan.monthlyPriceUsd;
          const beforeAnnual = plan.annualMonthlyPriceUsd;
          const beforeQuota = plan.quotaSummary;
          if (extraction.monthlyPriceUsd !== null && extraction.monthlyPriceUsd !== plan.monthlyPriceUsd) {
            plan.monthlyPriceUsd = extraction.monthlyPriceUsd;
          }
          if (extraction.annualMonthlyPriceUsd !== null && extraction.annualMonthlyPriceUsd !== beforeAnnual) {
            plan.annualMonthlyPriceUsd = extraction.annualMonthlyPriceUsd;
          }
          if (extraction.quotaSummary !== null && extraction.quotaSummary !== beforeQuota) {
            plan.quotaSummary = extraction.quotaSummary;
          }
          plan.lastVerifiedAt = nowIso;
          updatedPlanIds.push(plan.id);
          const priceChanged = before !== plan.monthlyPriceUsd;
          const quotaChanged =
            extraction.quotaSummary !== null && extraction.quotaSummary !== beforeQuota;
          if (quotaChanged && !quotaChanges.includes(plan.id)) quotaChanges.push(plan.id);
          if (priceChanged || quotaChanged) {
            newBriefings.push({
              id: `brief-${nowDate}-${plan.id}-${priceChanged ? 'price' : 'quota'}`,
              date: nowDate,
              detectedAt: nowIso,
              type: priceChanged ? 'plan-price-change' : 'quota-change',
              severity: 'info',
              title: `${plan.vendor} ${plan.name} ${priceChanged ? '구독료' : '한도'} 변경 감지`,
              summary: `공식 문서 구조화 추출로 ${plan.vendor} ${plan.name}의 ${priceChanged ? '구독료' : '공식 한도 요약'}이 갱신되었습니다.`,
              relatedPlanIds: [plan.id],
              relatedModelIds: [],
              metricsDelta: priceChanged
                ? {
                    label: '월 요금',
                    before: `$${before}`,
                    after: `$${plan.monthlyPriceUsd}`,
                  }
                : {
                    label: '공식 한도 요약',
                    before: beforeQuota ?? '미공개',
                    after: plan.quotaSummary ?? '미공개',
                  },
              verifiedBy: 'tier2-llm-doc',
              sourceUrls: [url],
            });
          }
        }
      }
    }
  }

  // ---------- 이상치 가드 ----------
  const beforeModels = loaded.models;
  const beforePlans = loaded.plans;
  const priceJumps = detectPriceJumps(beforeModels, models);
  const planPriceJumps = detectPlanPriceJumps(beforePlans, plans);
  const retiredTransitions = [
    ...detectRetiredTransitions(beforeModels, models),
    ...plans
      .filter((p) => p.status === 'retired' && beforePlans.find((x) => x.id === p.id)?.status !== 'retired')
      .map((p) => `plan:${p.id}`),
  ];
  const changedTotal = new Set([...addedModelIds, ...updatedModelIds, ...updatedPlanIds]).size;
  const totalCount = beforeModels.length + beforePlans.length;
  const gate = evaluateReviewGate({
    priceJumps,
    planPriceJumps,
    quotaChanges,
    retiredTransitions,
    changedCount: changedTotal,
    totalCount,
  });

  const report: SyncReport = {
    dryRun,
    ranAt: nowIso,
    failures,
    priceJumps,
    planPriceJumps,
    quotaChanges,
    retiredTransitions,
    changedCount: changedTotal,
    totalCount,
    requiresReview: gate.requiresReview,
    reviewReasons: gate.reasons,
    addedModelIds,
    updatedModelIds,
    updatedPlanIds,
    tier2Notes,
  };

  const finalBriefings = [...newBriefings, ...briefings];
  PlansDatasetSchema.parse(plans);
  ModelsDatasetSchema.parse(models);
  BriefingsDatasetSchema.parse(finalBriefings);
  if (!dryRun) {
    mkdirSync(resolve(rootDir, 'data'), { recursive: true });
    writeFileSync(resolve(rootDir, 'data/plans.json'), `${JSON.stringify(plans, null, 2)}\n`, 'utf-8');
    writeFileSync(resolve(rootDir, 'data/models.json'), `${JSON.stringify(models, null, 2)}\n`, 'utf-8');
    writeFileSync(
      resolve(rootDir, 'data/briefings.json'),
      `${JSON.stringify(finalBriefings, null, 2)}\n`,
      'utf-8'
    );
  }

  return { report, plans, models, briefings: finalBriefings };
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
