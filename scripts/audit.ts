/**
 * ValueRate AI — 전 모델 실측 감사 (bulk factual audit)
 *
 * 목적: 시드 데이터의 수치가 실제 1차 공식 카탈로그와 맞는지 일괄 대조한다.
 * (스키마 검증 ≠ 사실 검증이었던 구멍을 메운다.)
 *
 * 소스 (공개 카탈로그, 키 불필요):
 *  - OpenRouter  GET https://openrouter.ai/api/v1/models
 *  - OrcaRouter  GET https://api.orcarouter.ai/v1/models
 *  - OpenCode    GET https://opencode.ai/zen/v1/models
 *  - SambaNova   GET https://api.sambanova.ai/v1/models
 *  - Kilo Code   GET https://kilo.ai/api/models
 * 선택적 인증 소스 (환경변수 키가 있을 때만 조회):
 *  - Groq        GET https://api.groq.com/openai/v1/models   (GROQ_API_KEY)
 *  - Cerebras    GET https://api.cerebras.ai/v1/models       (CEREBRAS_API_KEY)
 * 문서 감사 (보고 전용, 자동 수정 없음):
 *  - Google AI Studio / Cloudflare Workers AI 공식 가격 문서 + LLM 추출 (인용 검증)
 *
 * 매칭 전략 (기존 sync의 정확일치 한계를 보완):
 *  1. apiModelId 정확 일치 (:free 접미사 유무 포함)
 *  2. canonical_slug 일치
 *  3. 이름 정규화 일치 (제조사 접두사·"(free)"·구두점 제거 후 비교)
 *
 * 사용법:
 *  npm run audit            # 리포트만 (reports/audit-report.json)
 *  npm run audit -- --fix   # 카탈로그 실측으로 가격/컨텍스트/최대출력 자동 정정
 *
 * --fix 시에도 카탈로그에서 찾지 못한 모델은 건드리지 않고 unverified로만 보고한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  ModelsDatasetSchema,
  HubsDatasetSchema,
  type Hub,
  type Model,
} from '../shared/schema';
import { verifyEvidenceQuote } from '../shared/evidence';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface CatalogEntry {
  apiModelId: string;
  canonicalSlug: string | null;
  name: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputPer1M: number | null;
  outputPer1M: number | null;
  cachedInputPer1M: number | null;
}

export interface ModelAuditResult {
  modelId: string;
  name: string;
  foundIn: string[];
  matchedApiId: Record<string, string>;
  mismatches: { field: string; hub?: string; ours: unknown; catalog: unknown }[];
  verdict: 'ok' | 'mismatch' | 'not-found';
}

export interface DocCoverageEntry {
  hubId: string;
  url: string;
  ok: boolean;
  error?: string;
  checked: {
    modelId: string;
    verdict: 'ok' | 'mismatch' | 'not-in-doc' | 'unverified';
    ours: string | null;
    doc: string | null;
  }[];
}

export interface AuditReport {
  ranAt: string;
  fixApplied: boolean;
  sources: { hubId: string; url: string; ok: boolean; entries: number; error?: string }[];
  // 허브별 감사 커버리지: 전체 라우트 중 몇 개를 카탈로그로 대조했는가
  coverage: { hubId: string; sourceOk: boolean; routesTotal: number; routesChecked: number; modelsFound: number }[];
  // 문서 기반 감사 (Google AI Studio / Cloudflare) — 보고 전용
  docCoverage: DocCoverageEntry[];
  results: ModelAuditResult[];
  summary: { total: number; ok: number; mismatch: number; notFound: number };
}

/** 이름 정규화: "Meta: Muse Ember 1.1 (free)" / "Meta Muse Ember 1.1" → "muse ember 1 1" */
export function normalizeModelName(raw: string, providerHint?: string): string {
  let s = raw.toLowerCase();
  // "Provider: Name" 형태 제거
  const colonIdx = s.indexOf(':');
  if (colonIdx > 0 && colonIdx < 40) s = s.slice(colonIdx + 1);
  s = s.replace(/\(free\)/g, ' ').replace(/:free\b/g, ' ');
  if (providerHint) {
    const p = providerHint.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const trimmed = s.trim();
    if (p && trimmed.startsWith(p)) {
      s = trimmed.slice(p.length);
    } else if (p && trimmed.startsWith(`${p.split(' ')[0]} `)) {
      // "Meta AI" 제공자지만 이름은 "Meta ..."로 시작하는 경우 첫 단어만 제거
      s = trimmed.slice(p.split(' ')[0].length);
    }
  }
  return s
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function perTokenToPer1M(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1_000_000 * 1_000_000) / 1_000_000;
}

function directPer1M(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1_000_000) / 1_000_000;
}

const OpenRouterPayload = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      canonical_slug: z.string().nullable().optional(),
      name: z.string().optional(),
      context_length: z.number().nullable().optional(),
      pricing: z.object({
        prompt: z.union([z.string(), z.number()]).nullable().optional(),
        completion: z.union([z.string(), z.number()]).nullable().optional(),
        input_cache_read: z.union([z.string(), z.number()]).nullable().optional(),
      }).passthrough().optional(),
      top_provider: z.object({
        max_completion_tokens: z.number().nullable().optional(),
      }).passthrough().optional(),
    }).passthrough()
  ),
});

export function parseOpenRouterCatalog(payload: unknown): CatalogEntry[] {
  const parsed = OpenRouterPayload.safeParse(payload);
  if (!parsed.success) return [];
  return parsed.data.data.map((e) => ({
    apiModelId: e.id,
    canonicalSlug: e.canonical_slug ?? null,
    name: e.name ?? e.id,
    contextWindow: e.context_length ?? null,
    maxOutputTokens: e.top_provider?.max_completion_tokens ?? null,
    inputPer1M: perTokenToPer1M(e.pricing?.prompt),
    outputPer1M: perTokenToPer1M(e.pricing?.completion),
    cachedInputPer1M: perTokenToPer1M(e.pricing?.input_cache_read),
  }));
}

const OrcaPayload = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      context_length: z.number().nullable().optional(),
      max_completion_tokens: z.number().nullable().optional(),
      pricing: z.object({
        prompt_per_million: z.union([z.string(), z.number()]).nullable().optional(),
        completion_per_million: z.union([z.string(), z.number()]).nullable().optional(),
        input_cache_read: z.union([z.string(), z.number()]).nullable().optional(),
      }).passthrough().optional(),
      top_provider: z.object({
        max_completion_tokens: z.number().nullable().optional(),
      }).passthrough().optional(),
    }).passthrough()
  ),
});

export function parseOrcaCatalog(payload: unknown): CatalogEntry[] {
  const parsed = OrcaPayload.safeParse(payload);
  if (!parsed.success) return [];
  return parsed.data.data
    // 가격/컨텍스트가 없는 별칭 엔트리(예: oc-glm-5-4-economy)도 매칭용으로 살린다
    .filter((e) => e.id.length > 0)
    .map((e) => ({
      apiModelId: e.id,
      canonicalSlug: null,
      name: e.name ?? e.id,
      contextWindow: e.context_length ?? null,
      maxOutputTokens: e.top_provider?.max_completion_tokens ?? e.max_completion_tokens ?? null,
      inputPer1M: directPer1M(e.pricing?.prompt_per_million),
      outputPer1M: directPer1M(e.pricing?.completion_per_million),
      cachedInputPer1M: perTokenToPer1M(e.pricing?.input_cache_read),
    }));
}

const OpenCodePayload = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      canonical_id: z.string().nullable().optional(),
      name: z.string().optional(),
      limit: z
        .object({
          context: z.number().nullable().optional(),
          output: z.number().nullable().optional(),
        })
        .passthrough()
        .optional(),
      cost: z
        .object({
          text: z
            .object({
              input: z
                .object({
                  price: z.union([z.string(), z.number()]).nullable().optional(),
                  cache: z
                    .object({ read: z.union([z.string(), z.number()]).nullable().optional() })
                    .passthrough()
                    .optional(),
                })
                .passthrough()
                .optional(),
              output: z
                .object({ price: z.union([z.string(), z.number()]).nullable().optional() })
                .passthrough()
                .optional(),
            })
            .passthrough()
            .optional(),
        })
        .passthrough()
        .optional(),
    }).passthrough()
  ),
});

/** OpenCode Zen 카탈로그: 가격은 cost.text.*.price (1M 토큰 USD), 스펙은 limit.* */
export function parseOpenCodeCatalog(payload: unknown): CatalogEntry[] {
  const parsed = OpenCodePayload.safeParse(payload);
  if (!parsed.success) return [];
  return parsed.data.data.map((e) => ({
    apiModelId: e.id,
    canonicalSlug: e.canonical_id ?? null,
    name: e.name ?? e.id,
    contextWindow: e.limit?.context ?? null,
    maxOutputTokens: e.limit?.output ?? null,
    inputPer1M: directPer1M(e.cost?.text?.input?.price),
    outputPer1M: directPer1M(e.cost?.text?.output?.price),
    cachedInputPer1M: directPer1M(e.cost?.text?.input?.cache?.read),
  }));
}

const SambaPayload = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      context_length: z.number().nullable().optional(),
      max_completion_tokens: z.number().nullable().optional(),
      pricing: z.object({
        prompt: z.union([z.string(), z.number()]).nullable().optional(),
        completion: z.union([z.string(), z.number()]).nullable().optional(),
        input_cache_read: z.union([z.string(), z.number()]).nullable().optional(),
      }).passthrough().optional(),
    }).passthrough()
  ),
});

/** SambaNova 카탈로그: 가격은 토큰당 USD 문자열 (OpenRouter와 동일 환산) */
export function parseSambaCatalog(payload: unknown): CatalogEntry[] {
  const parsed = SambaPayload.safeParse(payload);
  if (!parsed.success) return [];
  return parsed.data.data.map((e) => ({
    apiModelId: e.id,
    canonicalSlug: null,
    name: e.id,
    contextWindow: e.context_length ?? null,
    maxOutputTokens: e.max_completion_tokens ?? null,
    inputPer1M: perTokenToPer1M(e.pricing?.prompt),
    outputPer1M: perTokenToPer1M(e.pricing?.completion),
    cachedInputPer1M: perTokenToPer1M(e.pricing?.input_cache_read),
  }));
}

const KiloPayload = z.array(
  z.object({
    openrouterId: z.string().nullable().optional(),
    slug: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    priceInput: z.union([z.string(), z.number()]).nullable().optional(),
    priceOutput: z.union([z.string(), z.number()]).nullable().optional(),
    contextLength: z.number().nullable().optional(),
    maxOutputTokens: z.number().nullable().optional(),
  }).passthrough()
);

/** Kilo Code 공개 카탈로그 (최상위 배열, 가격은 1M 기준 문자열) */
export function parseKiloCatalog(payload: unknown): CatalogEntry[] {
  const parsed = KiloPayload.safeParse(payload);
  if (!parsed.success) return [];
  const out: CatalogEntry[] = [];
  for (const e of parsed.data) {
    const apiModelId = e.openrouterId ?? e.slug ?? null;
    if (!apiModelId) continue;
    out.push({
      apiModelId,
      canonicalSlug: e.openrouterId ?? null,
      name: e.name ?? apiModelId,
      contextWindow: e.contextLength ?? null,
      maxOutputTokens: e.maxOutputTokens ?? null,
      inputPer1M: directPer1M(e.priceInput),
      outputPer1M: directPer1M(e.priceOutput),
      cachedInputPer1M: null,
    });
  }
  return out;
}

const GenericCatalogPayload = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      context_window: z.number().nullable().optional(),
      context_length: z.number().nullable().optional(),
      max_completion_tokens: z.number().nullable().optional(),
      pricing: z.object({
        prompt: z.union([z.string(), z.number()]).nullable().optional(),
        completion: z.union([z.string(), z.number()]).nullable().optional(),
        prompt_per_million: z.union([z.string(), z.number()]).nullable().optional(),
        completion_per_million: z.union([z.string(), z.number()]).nullable().optional(),
        input_cache_read: z.union([z.string(), z.number()]).nullable().optional(),
      }).passthrough().optional(),
    }).passthrough()
  ),
});

/**
 * Groq/Cerebras 공용 방어형 파서.
 * 가격 단위 표기가 공급자마다 달라(토큰당 vs 1M당) 크기로 판정한다:
 * 0.01 미만이면 토큰당으로 간주해 1M으로 환산하고, 이상이면 1M 단가로 본다.
 */
export function parseGenericCatalog(payload: unknown): CatalogEntry[] {
  const parsed = GenericCatalogPayload.safeParse(payload);
  if (!parsed.success) return [];
  const conv = (perToken: unknown, perMillion: unknown): number | null => {
    if (perMillion !== null && perMillion !== undefined) return directPer1M(perMillion);
    if (perToken === null || perToken === undefined) return null;
    const n = Number(perToken);
    if (!Number.isFinite(n) || n < 0) return null;
    return n < 0.01 ? perTokenToPer1M(n) : directPer1M(n);
  };
  return parsed.data.data.map((e) => ({
    apiModelId: e.id,
    canonicalSlug: null,
    name: e.id,
    contextWindow: e.context_length ?? e.context_window ?? null,
    maxOutputTokens: e.max_completion_tokens ?? null,
    inputPer1M: conv(e.pricing?.prompt, e.pricing?.prompt_per_million),
    outputPer1M: conv(e.pricing?.completion, e.pricing?.completion_per_million),
    cachedInputPer1M: conv(e.pricing?.input_cache_read, undefined),
  }));
}

function buildIndex(entries: CatalogEntry[]) {
  const byApiId = new Map<string, CatalogEntry>();
  const byNameKey = new Map<string, CatalogEntry>();
  for (const e of entries) {
    byApiId.set(e.apiModelId.toLowerCase(), e);
    const noFree = e.apiModelId.replace(/:free$/, '').toLowerCase();
    if (!byApiId.has(noFree)) byApiId.set(noFree, e);
    if (e.canonicalSlug) byApiId.set(e.canonicalSlug.toLowerCase(), e);
    const nameKey = normalizeModelName(e.name, e.apiModelId.split('/')[0]);
    if (nameKey && !byNameKey.has(nameKey)) byNameKey.set(nameKey, e);
    // 제공자 접두사 제거 여부에 따른 비대칭을 흡수하기 위해 변형 키도 등록한다
    const bareNameKey = normalizeModelName(e.name);
    if (bareNameKey && !byNameKey.has(bareNameKey)) byNameKey.set(bareNameKey, e);
    const dropFirstKey = bareNameKey.split(' ').slice(1).join(' ');
    if (dropFirstKey && !byNameKey.has(dropFirstKey)) byNameKey.set(dropFirstKey, e);
    // api id 마지막 세그먼트도 이름 키로 등록 (예: meta/muse-ember → "muse ember")
    // OrcaRouter 별칭 접두사(oc-...)도 제거해 매칭한다 (예: oc-glm-5-4-economy)
    const tail = (e.apiModelId.split('/').pop()?.replace(/:free$/, '') ?? '').replace(/^oc-/, '');
    const tailKey = normalizeModelName(tail);
    if (tailKey && !byNameKey.has(tailKey)) byNameKey.set(tailKey, e);
  }
  return { byApiId, byNameKey };
}

export function findCatalogMatch(model: Model, index: ReturnType<typeof buildIndex>): CatalogEntry | null {
  const apiId = model.apiModelId.toLowerCase();
  const direct =
    index.byApiId.get(apiId) ??
    index.byApiId.get(apiId.replace(/:free$/, '')) ??
    index.byApiId.get(`${apiId}:free`);
  if (direct) return direct;
  // 제공자 접두사 제거 방식에 따라 키가 달라질 수 있어 후보 키들을 모두 시도한다
  const bare = normalizeModelName(model.name);
  const candidateKeys = [
    normalizeModelName(model.name, model.provider),
    bare,
    bare.split(' ').slice(1).join(' '),
    normalizeModelName(model.apiModelId.split('/').pop()?.replace(/:free$/, '') ?? ''),
    normalizeModelName(model.apiModelId.split('/').pop()?.replace(/:free$/, '') ?? '').split(' ').slice(1).join(' '),
  ];
  for (const key of candidateKeys) {
    if (key) {
      const hit = index.byNameKey.get(key);
      if (hit) return hit;
    }
  }
  return null;
}

function nearlyEqual(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < 0.0005;
}

/**
 * 문서 기반 감사 (보고 전용 — 자동 수정 없음).
 * 공개 카탈로그가 없는 허브(Google AI Studio, Cloudflare Workers AI)는
 * 공식 가격 문서에서 LLM으로만 추출할 수 있으며, 인용 검증 없이는 값을 인정하지 않는다.
 */
const DOC_AUDIT_DEFS = [
  { hubId: 'google-ai-studio', url: 'https://ai.google.dev/gemini-api/docs/pricing' },
  { hubId: 'cloudflare-workers-ai', url: 'https://developers.cloudflare.com/workers-ai/platform/pricing/' },
] as const;

const DocExtractionSchema = z.object({
  results: z.array(
    z.object({
      modelId: z.string(),
      inputPer1M: z.number().min(0).nullable(),
      outputPer1M: z.number().min(0).nullable(),
      evidenceQuote: z.string().nullable(),
    }).passthrough()
  ),
});

export async function runDocAudit(
  models: Model[],
  fetchFn: FetchFn,
  timeoutMs: number,
  offline: boolean
): Promise<DocCoverageEntry[]> {
  const apiKey = ((process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY) ?? '').trim();
  let client: unknown = null;
  let clientError: string | null = null;
  if (!offline && apiKey) {
    try {
      const mod = await import('@google/genai');
      client = new (mod as { GoogleGenAI: new (opts: { apiKey: string }) => unknown }).GoogleGenAI({ apiKey });
    } catch (err) {
      clientError = err instanceof Error ? err.message : String(err);
    }
  }

  const out: DocCoverageEntry[] = [];
  for (const def of DOC_AUDIT_DEFS) {
    const targets = models.filter((m) => m.hubPricing.some((r) => r.hubId === def.hubId));
    const empty: DocCoverageEntry['checked'] = [];
    if (offline) {
      out.push({ hubId: def.hubId, url: def.url, ok: false, error: 'offline mode', checked: empty });
      continue;
    }
    if (!apiKey) {
      out.push({ hubId: def.hubId, url: def.url, ok: false, error: 'LLM 미설정 — 문서 감사 생략 (GEMINI_API_KEY 필요)', checked: empty });
      continue;
    }
    if (!client) {
      out.push({ hubId: def.hubId, url: def.url, ok: false, error: `LLM 클라이언트 로드 실패: ${clientError}`, checked: empty });
      continue;
    }

    let text = '';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await fetchFn(def.url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ValueRateAI-Audit/1.0' },
        });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .slice(0, 60000);
    } catch (err) {
      out.push({
        hubId: def.hubId,
        url: def.url,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        checked: empty,
      });
      continue;
    }

    try {
      const ai = client as {
        models: { generateContent: (req: unknown) => Promise<{ text?: string }> };
      };
      const list = targets
        .map((m) => {
          const route = m.hubPricing.find((r) => r.hubId === def.hubId);
          return `- modelId=${m.id} apiModelId=${m.apiModelId} name=${m.name} ours=${route?.inputPer1M}/${route?.outputPer1M} per 1M tokens`;
        })
        .join('\n');
      const prompt = [
        'You extract per-1M-token USD pricing from an official provider pricing document.',
        'Return ONLY JSON: {"results":[{"modelId":"...","inputPer1M":number|null,"outputPer1M":number|null,"evidenceQuote":string|null}]}',
        'Use null for prices not explicitly stated for that model. Never guess or convert units (e.g. neurons) into token prices.',
        'evidenceQuote must be a verbatim short quote from the document supporting the price.',
        `Document URL: ${def.url}`,
        'Models to check:',
        list,
        text,
      ].join('\n');
      const result = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      const parsed = DocExtractionSchema.safeParse(JSON.parse(result.text ?? ''));
      if (!parsed.success) {
        out.push({ hubId: def.hubId, url: def.url, ok: false, error: '문서 추출 스키마 검증 실패', checked: empty });
        continue;
      }
      const byModel = new Map(parsed.data.results.map((r) => [r.modelId, r]));
      const checked = targets.map((m) => {
        const route = m.hubPricing.find((r) => r.hubId === def.hubId);
        const ours = route ? `${route.inputPer1M}/${route.outputPer1M}` : null;
        const doc = byModel.get(m.id);
        if (!doc) return { modelId: m.id, verdict: 'not-in-doc' as const, ours, doc: null };
        const docStr =
          doc.inputPer1M !== null || doc.outputPer1M !== null
            ? `$${doc.inputPer1M}/$${doc.outputPer1M}`
            : null;
        if (
          doc.inputPer1M === null ||
          doc.outputPer1M === null ||
          !verifyEvidenceQuote(text, doc.evidenceQuote)
        ) {
          return { modelId: m.id, verdict: 'unverified' as const, ours, doc: docStr };
        }
        const match =
          route !== undefined &&
          nearlyEqual(route.inputPer1M, doc.inputPer1M) &&
          nearlyEqual(route.outputPer1M, doc.outputPer1M);
        return { modelId: m.id, verdict: match ? ('ok' as const) : ('mismatch' as const), ours, doc: docStr };
      });
      out.push({ hubId: def.hubId, url: def.url, ok: true, checked });
    } catch (err) {
      out.push({
        hubId: def.hubId,
        url: def.url,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        checked: empty,
      });
    }
  }
  return out;
}

export interface RunAuditOptions {
  fix?: boolean;
  offline?: boolean;
  fetchFn?: FetchFn;
  now?: Date;
  models?: Model[];
  hubs?: Hub[];
  rootDir?: string;
  timeoutMs?: number;
}

export async function runAudit(options: RunAuditOptions = {}): Promise<{
  report: AuditReport;
  models: Model[];
}> {
  const fix = options.fix ?? false;
  const offline = options.offline ?? false;
  const fetchFn: FetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 30000;
  const now = options.now ?? new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const rootDir = options.rootDir ?? process.cwd();

  const loadedModels: Model[] =
    options.models ??
    ModelsDatasetSchema.parse(JSON.parse(readFileSync(resolve(rootDir, 'data/models.json'), 'utf-8')));
  const hubs: Hub[] =
    options.hubs ??
    HubsDatasetSchema.parse(JSON.parse(readFileSync(resolve(rootDir, 'data/hubs.json'), 'utf-8')));
  const models: Model[] = JSON.parse(JSON.stringify(loadedModels));
  const sources: AuditReport['sources'] = [];
  const catalogs = new Map<string, CatalogEntry[]>();

  if (!offline) {
    const defs: {
      hubId: string;
      url: string;
      parse: (p: unknown) => CatalogEntry[];
      apiKeyEnv?: string;
    }[] = [
      { hubId: 'openrouter', url: 'https://openrouter.ai/api/v1/models', parse: parseOpenRouterCatalog },
      { hubId: 'orcarouter', url: 'https://api.orcarouter.ai/v1/models', parse: parseOrcaCatalog },
      { hubId: 'opencode', url: 'https://opencode.ai/zen/v1/models', parse: parseOpenCodeCatalog },
      { hubId: 'sambanova', url: 'https://api.sambanova.ai/v1/models', parse: parseSambaCatalog },
      { hubId: 'kilo-code', url: 'https://kilo.ai/api/models', parse: parseKiloCatalog },
      { hubId: 'groq', url: 'https://api.groq.com/openai/v1/models', parse: parseGenericCatalog, apiKeyEnv: 'GROQ_API_KEY' },
      { hubId: 'cerebras', url: 'https://api.cerebras.ai/v1/models', parse: parseGenericCatalog, apiKeyEnv: 'CEREBRAS_API_KEY' },
    ];
    for (const def of defs) {
      const apiKey = def.apiKeyEnv ? (process.env[def.apiKeyEnv] ?? '').trim() : '';
      if (def.apiKeyEnv && !apiKey) {
        sources.push({
          hubId: def.hubId,
          url: def.url,
          ok: false,
          entries: 0,
          error: `skipped: ${def.apiKeyEnv} 미설정`,
        });
        continue;
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let res: Response;
        try {
          res = await fetchFn(def.url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'ValueRateAI-Audit/1.0',
              ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            },
          });
        } finally {
          clearTimeout(timer);
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const entries = def.parse(await res.json());
        catalogs.set(def.hubId, entries);
        sources.push({ hubId: def.hubId, url: def.url, ok: true, entries: entries.length });
      } catch (err) {
        sources.push({
          hubId: def.hubId,
          url: def.url,
          ok: false,
          entries: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } else {
    sources.push({ hubId: 'offline', url: '', ok: false, entries: 0, error: 'offline mode' });
  }

  const indexes = new Map<string, ReturnType<typeof buildIndex>>();
  for (const [hubId, entries] of catalogs) indexes.set(hubId, buildIndex(entries));

  const results: ModelAuditResult[] = [];

  for (const model of models) {
    const mismatches: ModelAuditResult['mismatches'] = [];
    const foundIn: string[] = [];
    const matchedApiId: Record<string, string> = {};
    // 공식원가 자동 정정은 "무료변형 아닌 실측가"가 카탈로그 간 일치할 때만 (허브 할인은 공식가와 다를 수 있음)
    const pricedEntries: { hubId: string; input: number; output: number }[] = [];
    const ctxValues: number[] = [];
    const maxValues: number[] = [];
    let anyVerifiedField = false;

    for (const [hubId, index] of indexes) {
      const entry = findCatalogMatch(model, index);
      if (!entry) continue;
      foundIn.push(hubId);
      matchedApiId[hubId] = entry.apiModelId;

      const route = model.hubPricing.find((r) => r.hubId === hubId);
      const routePriced = entry.inputPer1M !== null && entry.outputPer1M !== null;
      const isFreeVariant = /:free$|-free$/i.test(entry.apiModelId);
      if (
        entry.inputPer1M !== null ||
        entry.outputPer1M !== null ||
        entry.contextWindow !== null ||
        entry.maxOutputTokens !== null
      ) {
        anyVerifiedField = true;
      }
      if (entry.contextWindow !== null) ctxValues.push(entry.contextWindow);
      if (entry.maxOutputTokens !== null) maxValues.push(entry.maxOutputTokens);

      const routeIsZeroPriced =
        route !== undefined && route.inputPer1M === 0 && route.outputPer1M === 0;
      if (route && routePriced && isFreeVariant && !routeIsZeroPriced) {
        // 무료 변형 카탈로그 진입으로 유료 라우트 가격을 판정/덮어쓰지 않는다
        mismatches.push({
          field: 'routePrice',
          hub: hubId,
          ours: `${route.inputPer1M}/${route.outputPer1M}`,
          catalog: 'free-variant-only',
        });
      } else if (route && routePriced) {
        if (!nearlyEqual(route.inputPer1M, entry.inputPer1M)) {
          mismatches.push({ field: 'inputPer1M', hub: hubId, ours: route.inputPer1M, catalog: entry.inputPer1M });
        }
        if (!nearlyEqual(route.outputPer1M, entry.outputPer1M)) {
          mismatches.push({ field: 'outputPer1M', hub: hubId, ours: route.outputPer1M, catalog: entry.outputPer1M });
        }
      }
      if (routePriced && !isFreeVariant) {
        pricedEntries.push({ hubId, input: entry.inputPer1M as number, output: entry.outputPer1M as number });
      }
      if (model.contextWindow !== null && entry.contextWindow !== null && model.contextWindow !== entry.contextWindow) {
        mismatches.push({ field: 'contextWindow', hub: hubId, ours: model.contextWindow, catalog: entry.contextWindow });
      }
      if (
        model.maxOutputTokens !== null &&
        entry.maxOutputTokens !== null &&
        model.maxOutputTokens !== entry.maxOutputTokens
      ) {
        mismatches.push({ field: 'maxOutputTokens', hub: hubId, ours: model.maxOutputTokens, catalog: entry.maxOutputTokens });
      }
    }

    // 공식원가 판정: 실측 카탈로그 2곳 이상이 모두 일치할 때만 공식가로 확정한다.
    // 단일 카탈로그 가격은 허브 실제가일 뿐 제조사 공식가가 아닐 수 있으므로 확정하지 않는다.
    const consensus =
      pricedEntries.length >= 2 &&
      pricedEntries.every(
        (p) => nearlyEqual(p.input, pricedEntries[0].input) && nearlyEqual(p.output, pricedEntries[0].output)
      )
        ? pricedEntries[0]
        : null;
    if (pricedEntries.length > 0 && !consensus) {
      const desc = pricedEntries.map((p) => `${p.hubId}=$${p.input}/$${p.output}`).join(', ');
      mismatches.push({ field: 'officialInputPer1M', ours: model.officialPricing.inputPer1M, catalog: `catalogs-disagree (${desc})` });
      mismatches.push({ field: 'officialOutputPer1M', ours: model.officialPricing.outputPer1M, catalog: `catalogs-disagree (${desc})` });
    } else if (consensus) {
      if (!nearlyEqual(model.officialPricing.inputPer1M, consensus.input)) {
        mismatches.push({ field: 'officialInputPer1M', ours: model.officialPricing.inputPer1M, catalog: consensus.input });
      }
      if (!nearlyEqual(model.officialPricing.outputPer1M, consensus.output)) {
        mismatches.push({ field: 'officialOutputPer1M', ours: model.officialPricing.outputPer1M, catalog: consensus.output });
      }
    }

    // 가격이든 스펙이든 실측 필드가 하나도 없는 별칭 매칭은 "발견"으로 보지 않는다
    const verdict: ModelAuditResult['verdict'] =
      foundIn.length === 0 || !anyVerifiedField
        ? 'not-found'
        : mismatches.length > 0
          ? 'mismatch'
          : 'ok';

    results.push({ modelId: model.id, name: model.name, foundIn, matchedApiId, mismatches, verdict });

    if (fix && verdict === 'not-found') {
      // 카탈로그에서 확인되지 않는 모델은 활성 노출을 멈추고 caution으로 내린다
      model.status = 'caution';
      model.cautionReason = `공식 카탈로그들에서 확인되지 않음 (audit ${nowIso.slice(0, 10)}) — 가격/스펙 미검증`;
      model.lastVerifiedAt = nowIso;
    }

    if (fix && verdict !== 'not-found' && model.status === 'caution') {
      // 다시 카탈로그에서 확인되면 활성으로 복귀
      model.status = 'active';
      model.cautionReason = null;
    }

    if (fix && verdict === 'mismatch') {
      // 실측값으로 정정: 컨텍스트/최대출력은 카탈로그 값들이 일치할 때만, 가격은 허브별 라우트, 공식원가는 교차합치 시에만
      for (const [hubId, index] of indexes) {
        const entry = findCatalogMatch(model, index);
        if (!entry) continue;
        const route = model.hubPricing.find((r) => r.hubId === hubId);
        const isFreeVariant = /:free$|-free$/i.test(entry.apiModelId);
        const routeIsZeroPriced =
          route !== undefined && route.inputPer1M === 0 && route.outputPer1M === 0;
        // 무료 변형은 유료로 기록된 라우트를 덮지 못하고, available로 부활시키지도 않는다
        if (route && entry.inputPer1M !== null && entry.outputPer1M !== null) {
          if (!(isFreeVariant && !routeIsZeroPriced)) {
            route.inputPer1M = entry.inputPer1M;
            route.outputPer1M = entry.outputPer1M;
            route.available = true;
          }
        }
      }
      if (consensus) {
        model.officialPricing = {
          ...model.officialPricing,
          inputPer1M: consensus.input,
          outputPer1M: consensus.output,
          unitNote: `자동 실측 정정 (audit ${nowIso.slice(0, 10)}): 복수 0% 카탈로그 교차합치 단가`,
        };
      }
      // 스펙은 출처 카탈로그들이 일치할 때만 교체한다 (출처별 상이하면 유지 + 리포트에 남김)
      const uniqCtx = [...new Set(ctxValues)];
      if (uniqCtx.length === 1) model.contextWindow = uniqCtx[0];
      const uniqMax = [...new Set(maxValues)];
      if (uniqMax.length === 1) model.maxOutputTokens = uniqMax[0];
      model.lastVerifiedAt = nowIso;
    }
  }

  // 허브별 커버리지: 라우트 전체 vs 실제 카탈로그로 대조된 라우트
  const coverage = sources
    .filter((s) => s.hubId !== 'offline')
    .map((s) => {
      const routesTotal = models.reduce(
        (acc, m) => acc + m.hubPricing.filter((r) => r.hubId === s.hubId).length,
        0
      );
      const modelsFound = results.filter((r) => r.foundIn.includes(s.hubId)).length;
      const routesChecked = results.filter(
        (r) =>
          r.matchedApiId[s.hubId] !== undefined &&
          (models.find((m) => m.id === r.modelId)?.hubPricing.some((x) => x.hubId === s.hubId) ?? false)
      ).length;
      return { hubId: s.hubId, sourceOk: s.ok, routesTotal, routesChecked, modelsFound };
    });

  const docCoverage = await runDocAudit(models, fetchFn, timeoutMs, offline);

  const report: AuditReport = {
    ranAt: nowIso,
    fixApplied: fix,
    sources,
    coverage,
    docCoverage,
    results,
    summary: {
      total: results.length,
      ok: results.filter((r) => r.verdict === 'ok').length,
      mismatch: results.filter((r) => r.verdict === 'mismatch').length,
      notFound: results.filter((r) => r.verdict === 'not-found').length,
    },
  };

  if (fix && !offline) {
    ModelsDatasetSchema.parse(models);
    mkdirSync(resolve(rootDir, 'data'), { recursive: true });
    writeFileSync(resolve(rootDir, 'data/models.json'), `${JSON.stringify(models, null, 2)}\n`, 'utf-8');
  }
  // fix 모드에서 발견할 문제가 없으면 리포트를 쓰지 않는다 (주간 PR에 타임스탬프 노이즈 방지)
  if (!fix || report.summary.mismatch + report.summary.notFound > 0) {
    mkdirSync(resolve(rootDir, 'reports'), { recursive: true });
    writeFileSync(
      resolve(rootDir, 'reports/audit-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      'utf-8'
    );
  }

  return { report, models };
}

const isMain =
  process.argv[1]?.endsWith('audit.ts') || process.argv[1]?.endsWith('audit.js');

if (isMain) {
  const args = process.argv.slice(2);
  const fix = args.includes('--fix');
  const offline = args.includes('--offline');
  const { report } = await runAudit({ fix, offline });
  console.log(JSON.stringify(report, null, 2));
}
