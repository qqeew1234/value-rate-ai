import { z } from 'zod';

/**
 * 1차 공식 출처(1st-Party) 허용 도메인 화이트리스트
 * 2차 블로그·리뷰·커뮤니티 도메인은 원천 차단한다.
 */
export const FIRST_PARTY_DOMAINS = [
  // Model Labs (원가·스펙 기준)
  'deepmind.google',
  'ai.google.dev',
  'aistudio.google.com',
  'cloud.google.com',
  'openai.com',
  'platform.openai.com',
  'developers.openai.com',
  'anthropic.com',
  'docs.anthropic.com',
  'ai.meta.com',
  'llama.com',
  'cohere.com',
  'docs.cohere.com',
  'mistral.ai',
  'docs.mistral.ai',
  'deepseek.com',
  'api-docs.deepseek.com',
  'platform.deepseek.com',
  'qwen.ai',
  'qwenlm.github.io',
  'alibabacloud.com',
  'z.ai',
  'docs.z.ai',
  'open.bigmodel.cn',
  'minimax.io',
  'platform.minimax.io',
  'huggingface.co',

  // Hubs, Gateways & Coding Agents (마크업·수수료·가용성 기준)
  'openrouter.ai',
  'orcarouter.ai',
  'orcacyber.com',
  'opencode.ai',
  'groq.com',
  'console.groq.com',
  'cloudflare.com',
  'developers.cloudflare.com',
  'sambanova.ai',
  'cloud.sambanova.ai',
  'docs.sambanova.ai',
  'cerebras.ai',
  'cloud.cerebras.ai',
  'inference-docs.cerebras.ai',
  'kilocode.ai',
  'kilo.ai',
  'openclaw.ai',
  'pi.dev',
  'nousresearch.com',
  'hermes-agent.nousresearch.com',
  'github.com',
  'docs.github.com',
  'github.blog',
] as const;

export const BLOCKED_SECOND_PARTY_DOMAINS = [
  'medium.com',
  'substack.com',
  'reddit.com',
  'news.ycombinator.com',
  'dev.to',
  'velog.io',
  'tistory.com',
  'towardsdatascience.com',
  'x.com',
  'twitter.com',
  'youtube.com',
] as const;

/**
 * URL이 1차 공식 도메인 화이트리스트에 속하는지 검증한다.
 */
export function isFirstPartyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();

    if (
      BLOCKED_SECOND_PARTY_DOMAINS.some(
        (blocked) => host === blocked || host.endsWith(`.${blocked}`)
      )
    ) {
      return false;
    }

    return FIRST_PARTY_DOMAINS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    );
  } catch {
    return false;
  }
}

export const FirstPartyUrlSchema = z
  .string()
  .url('유효한 HTTPS URL이어야 합니다.')
  .refine(
    isFirstPartyUrl,
    '1차 공식 출처(1st-Party Whitelist) 도메인 URL만 허용됩니다.'
  );

export const IsoDateTimeSchema = z
  .string()
  .datetime({ offset: true, message: 'ISO-8601 UTC 타임스탬프 형식이어야 합니다.' });

export const RecordStatusSchema = z.enum(['active', 'caution', 'retired']);
export type RecordStatus = z.infer<typeof RecordStatusSchema>;

export const HubCategorySchema = z.enum([
  'router-gateway',
  'agent-harness',
  'low-cost-inference',
]);
export type HubCategory = z.infer<typeof HubCategorySchema>;

export const BillingUnitSchema = z.enum([
  'tokens',
  'neurons',
  'subscription',
  'byok',
]);
export type BillingUnit = z.infer<typeof BillingUnitSchema>;

export const HubPricingSchema = z.object({
  subscriptionMonthlyUsd: z.number().min(0).nullable(),
  subscriptionNote: z.string().min(1),
  tokenMarkupPercent: z.number().min(0).nullable(),
  topupFeePercent: z.number().min(0).nullable(),
  topupFixedFeeUsd: z.number().min(0).nullable(),
  billingUnit: BillingUnitSchema,
  freeTierSummary: z.string().nullable(),
  unlockBenefitSummary: z.string().nullable(),
});
export type HubPricing = z.infer<typeof HubPricingSchema>;

export const HubAttributesSchema = z.object({
  zeroMarkup: z.boolean(),
  noCardFreeTrial: z.boolean(),
  openSourceMit: z.boolean(),
  openaiCompatible: z.boolean(),
  zdrSupported: z.boolean().nullable(),
});
export type HubAttributes = z.infer<typeof HubAttributesSchema>;

export const HubSnippetsSchema = z.object({
  dotenv: z.string().min(1),
  opencodeJson: z.string().min(1),
});
export type HubSnippets = z.infer<typeof HubSnippetsSchema>;

export const HubGithubRepoSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'owner/repo 형식이어야 합니다.')
  .nullable();

export const HubSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    category: HubCategorySchema,
    hasUnlockBenefit: z.boolean(),
    status: RecordStatusSchema,
    tagline: z.string().min(1),
    description: z.string().min(1),
    homepageUrl: FirstPartyUrlSchema,
    githubRepo: HubGithubRepoSchema,
    latestReleaseTag: z.string().nullable(),
    pricing: HubPricingSchema,
    attributes: HubAttributesSchema,
    compatibleAgents: z.array(z.string().min(1)).min(1),
    snippets: HubSnippetsSchema,
    tags: z.array(z.string().min(1)).min(1),
    cautionReason: z.string().nullable(),
    sourceUrls: z.array(FirstPartyUrlSchema).min(1),
    lastVerifiedAt: IsoDateTimeSchema,
  })
  .superRefine((hub, ctx) => {
    const issue = (path: string[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    // 마크업 0% 플래그와 실제 마크업 수치의 상호 일관성
    if (hub.attributes.zeroMarkup && hub.pricing.tokenMarkupPercent !== 0) {
      issue(['attributes', 'zeroMarkup'], 'zeroMarkup=true 인데 tokenMarkupPercent가 0이 아닙니다.');
    }
    if (hub.pricing.tokenMarkupPercent === 0 && !hub.attributes.zeroMarkup) {
      issue(['attributes', 'zeroMarkup'], 'tokenMarkupPercent=0 인데 zeroMarkup=false 입니다.');
    }
    // 구독 과금이면 구독료가 확정돼 있어야 한다 (0원 구독은 tokens/byok로 표현)
    if (hub.pricing.billingUnit === 'subscription' && hub.pricing.subscriptionMonthlyUsd === null) {
      issue(['pricing', 'subscriptionMonthlyUsd'], 'billingUnit=subscription 인데 구독료가 null 입니다.');
    }
    // 해금 혜택이 있다고 선언했으면 설명이 있어야 한다
    if (hub.hasUnlockBenefit && !hub.pricing.unlockBenefitSummary) {
      issue(['pricing', 'unlockBenefitSummary'], 'hasUnlockBenefit=true 인데 해금 혜택 설명이 없습니다.');
    }
    // 주의/종료 상태는 사유가 필수
    if (hub.status !== 'active' && !hub.cautionReason) {
      issue(['cautionReason'], 'status가 active가 아닌데 cautionReason이 없습니다.');
    }
  });
export type Hub = z.infer<typeof HubSchema>;

export const ModelModalitySchema = z.enum([
  'text-coding',
  'audio-stt-tts',
  'image-video',
]);
export type ModelModality = z.infer<typeof ModelModalitySchema>;

export const OfficialPricingSchema = z.object({
  inputPer1M: z.number().min(0).nullable(),
  outputPer1M: z.number().min(0).nullable(),
  cachedInputPer1M: z.number().min(0).nullable(),
  unitNote: z.string().nullable(),
});
export type OfficialPricing = z.infer<typeof OfficialPricingSchema>;

export const HubRoutePricingSchema = z.object({
  hubId: z.string().regex(/^[a-z0-9-]+$/),
  inputPer1M: z.number().min(0).nullable(),
  outputPer1M: z.number().min(0).nullable(),
  freeTierAvailable: z.boolean(),
  available: z.boolean(),
  note: z.string().nullable(),
});
export type HubRoutePricing = z.infer<typeof HubRoutePricingSchema>;

export const ModelSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9.-]+$/),
    apiModelId: z.string().min(1),
    name: z.string().min(1),
    provider: z.string().min(1),
    modality: ModelModalitySchema,
    status: RecordStatusSchema,
    contextWindow: z.number().int().positive().nullable(),
    maxOutputTokens: z.number().int().positive().nullable(),
    officialPricing: OfficialPricingSchema,
    hubPricing: z.array(HubRoutePricingSchema).min(1),
    highlights: z.array(z.string().min(1)).min(1),
    summary: z.string().min(1),
    // 감사에서 카탈로그 미발견 시 채워지는 사유 (기존 데이터 호환을 위해 default null)
    cautionReason: z.string().nullable().default(null),
    sourceUrls: z.array(FirstPartyUrlSchema).min(1),
    lastVerifiedAt: IsoDateTimeSchema,
  })
  .superRefine((model, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (model.status !== 'active' && !model.cautionReason) {
      issue(['cautionReason'], 'status가 active가 아닌데 cautionReason이 없습니다.');
    }
    // 사용 가능 라우트는 가격이 확정돼 있어야 한다 (미확정 가격으로 available=true 금지)
    model.hubPricing.forEach((route, i) => {
      if (route.available && (route.inputPer1M === null || route.outputPer1M === null)) {
        issue(['hubPricing', i], `available=true 인데 가격이 null 입니다 (hubId=${route.hubId}).`);
      }
    });
    // 같은 허브 라우트 중복 금지
    const seen = new Set<string>();
    for (const route of model.hubPricing) {
      if (seen.has(route.hubId)) {
        issue(['hubPricing'], `중복된 hubId 라우트: ${route.hubId}`);
      }
      seen.add(route.hubId);
    }
  });
export type Model = z.infer<typeof ModelSchema>;

export const BriefingTypeSchema = z.enum([
  'price-drop',
  'new-model',
  'hub-policy',
  'deprecation',
]);
export type BriefingType = z.infer<typeof BriefingTypeSchema>;

export const BriefingSeveritySchema = z.enum(['signal', 'info', 'caution']);
export type BriefingSeverity = z.infer<typeof BriefingSeveritySchema>;

export const BriefingDeltaSchema = z.object({
  label: z.string().min(1),
  before: z.string().nullable(),
  after: z.string().min(1),
});

export const BriefingSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  detectedAt: IsoDateTimeSchema,
  type: BriefingTypeSchema,
  severity: BriefingSeveritySchema,
  title: z.string().min(1),
  summary: z.string().min(1),
  relatedHubIds: z.array(z.string()),
  relatedModelIds: z.array(z.string()),
  metricsDelta: BriefingDeltaSchema.nullable(),
  verifiedBy: z.enum(['tier1-api', 'tier2-llm-doc', 'seed-audit']),
  sourceUrls: z.array(FirstPartyUrlSchema).min(1),
});
export type Briefing = z.infer<typeof BriefingSchema>;

export const HubsDatasetSchema = z.array(HubSchema).min(1);
export const ModelsDatasetSchema = z.array(ModelSchema).min(1);
export const BriefingsDatasetSchema = z.array(BriefingSchema).min(1);

/**
 * Tier 2 LLM Structured Output 추출 스키마 (확인되지 않은 수치는 반드시 null 반환)
 */
export const DocPricingExtractionSchema = z.object({
  tokenMarkupPercent: z.number().min(0).nullable(),
  topupFeePercent: z.number().min(0).nullable(),
  topupFixedFeeUsd: z.number().min(0).nullable(),
  subscriptionMonthlyUsd: z.number().min(0).nullable(),
  freeTierSummary: z.string().nullable(),
  unlockBenefitSummary: z.string().nullable(),
  isDeprecatedOrRetired: z.boolean(),
  evidenceQuote: z.string().nullable(),
});
export type DocPricingExtraction = z.infer<typeof DocPricingExtractionSchema>;

/**
 * 주간 신규 허브·에이전트 발굴 후보 스키마
 */
export const DiscoveredCandidateSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  homepageUrl: z.string().url(),
  githubUrl: z.string().url().nullable(),
  stars: z.number().int().min(0).nullable(),
  license: z.string().nullable(),
  suggestedCategory: HubCategorySchema,
  pricingSummary: z.string(),
  discoveredFrom: z.enum(['github-topic', 'openrouter-integrations', 'opencode-partners']),
  discoveredAt: IsoDateTimeSchema,
});
export type DiscoveredCandidate = z.infer<typeof DiscoveredCandidateSchema>;
