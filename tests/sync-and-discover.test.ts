import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HubsDatasetSchema,
  ModelsDatasetSchema,
  BriefingsDatasetSchema,
  type Model,
} from '../shared/schema.ts';
import {
  parseOpenRouterModels,
  meetsAutoAddCriteria,
  isDerivativeVariant,
  detectPriceJumps,
  evaluateReviewGate,
  runSync,
  verifyEvidenceQuote,
  normalizeEvidenceText,
  type FetchFn,
} from '../scripts/sync.ts';
import {
  parseGithubSearch,
  extractGithubReposFromHtml,
  runDiscover,
} from '../scripts/discover.ts';

const hubs = HubsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/hubs.json'), 'utf-8'))
);
const models = ModelsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/models.json'), 'utf-8'))
);
const briefings = BriefingsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/briefings.json'), 'utf-8'))
);

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

describe('openrouter parsing & auto-add criteria', () => {
  it('converts per-token USD strings to per-1M rates', () => {
    const parsed = parseOpenRouterModels({
      data: [
        {
          id: 'z-ai/glm-5.3-flash',
          name: 'GLM 5.3 Flash',
          context_length: 200000,
          pricing: { prompt: '0.00000015', completion: '0.0000005' },
          architecture: { modality: 'text->text' },
        },
      ],
    });
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].inputPer1M, 0.15);
    assert.equal(parsed[0].outputPer1M, 0.5);
  });

  it('auto-adds major providers and <= $1 input models, rejects expensive unknown', () => {
    assert.equal(
      meetsAutoAddCriteria({
        apiModelId: 'acme/tiny',
        name: 'Tiny',
        provider: 'acme',
        contextWindow: null,
        inputPer1M: 0.2,
        outputPer1M: 0.4,
        modality: 'text-coding',
      }),
      true
    );
    assert.equal(
      meetsAutoAddCriteria({
        apiModelId: 'acme/pricey',
        name: 'Pricey',
        provider: 'acme',
        contextWindow: null,
        inputPer1M: 9,
        outputPer1M: 30,
        modality: 'text-coding',
      }),
      false
    );
    assert.equal(
      meetsAutoAddCriteria({
        apiModelId: 'google/gemini-x',
        name: 'Gemini X',
        provider: 'google',
        contextWindow: null,
        inputPer1M: 9,
        outputPer1M: 30,
        modality: 'text-coding',
      }),
      true
    );
  });

  it('classifies derivative variants (call/billing/execution modes, not independent models)', () => {
    for (const id of [
      'openai/gpt-x:batch',
      'acme/m:free',
      'acme/m:beta',
      'acme/m:extended',
      'qwen/qwen4-35b:tee',
      'openrouter/free',
    ]) {
      assert.equal(isDerivativeVariant(id), true, id);
    }
    for (const id of ['openai/gpt-x', 'z-ai/glm-5.3-flash', 'acme/m:nitro']) {
      assert.equal(isDerivativeVariant(id), false, id);
    }
  });

  it('never auto-adds derivative variants, even for major providers or free routes', () => {
    assert.equal(
      meetsAutoAddCriteria({
        apiModelId: 'google/gemini-x:batch',
        name: 'Gemini X (batch)',
        provider: 'google',
        contextWindow: null,
        inputPer1M: 9,
        outputPer1M: 30,
        modality: 'text-coding',
      }),
      false
    );
    assert.equal(
      meetsAutoAddCriteria({
        apiModelId: 'acme/tiny:free',
        name: 'Tiny Free',
        provider: 'acme',
        contextWindow: null,
        inputPer1M: 0,
        outputPer1M: 0,
        modality: 'text-coding',
      }),
      false
    );
  });
});

describe('briefing id generation', () => {
  it('slugifies dotted model ids in price-change briefing ids so output passes schema', async () => {
    // glm-5.3-flash 등 '.'가 포함된 큐레이션 모델의 가격 변경 브리핑 id가
    // 스키마 패턴(^[a-z0-9-]+$)을 위반하면 스냅샷 전체가 validate 단계에서 깨진다
    const catalogFetch: FetchFn = async (url) => {
      if (url.startsWith('https://openrouter.ai/api/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'z-ai/glm-5.3-flash',
                name: 'GLM 5.3 Flash',
                context_length: 200000,
                pricing: { prompt: '0.0000002', completion: '0.0000006' },
                architecture: { modality: 'text->text' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('ECONNRESET simulated outage');
    };
    const { briefings: outBriefings } = await runSync({
      dryRun: true,
      fetchFn: catalogFetch,
      hubs: clone(hubs),
      models: clone(models),
      briefings: clone(briefings),
      now: new Date('2026-12-12T00:00:00Z'),
    });
    const priceBriefing = outBriefings.find((b) => b.id.startsWith('brief-2026-12-12-'));
    assert.ok(priceBriefing, 'price-change briefing should be generated for glm-5.3-flash');
    assert.deepEqual(priceBriefing.relatedModelIds, ['glm-5.3-flash']);
    assert.equal(priceBriefing.id, 'brief-2026-12-12-glm-5-3-flash-price');
    assert.match(priceBriefing.id, /^[a-z0-9-]+$/);
    BriefingsDatasetSchema.parse(outBriefings);
  });
});

describe('derivative variants & stub briefings', () => {
  const catalogFetchWith = (entries: unknown[]): FetchFn => async (url) => {
    if (url.startsWith('https://openrouter.ai/api/v1/models')) {
      return new Response(JSON.stringify({ data: entries }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error('ECONNRESET simulated outage');
  };

  it('adds the base model only — no :batch/:free stubs and no stub briefing', async () => {
    const { models: outModels, briefings: outBriefings, report } = await runSync({
      dryRun: true,
      fetchFn: catalogFetchWith([
        {
          id: 'openai/gpt-x-test',
          name: 'GPT X Test',
          context_length: 128000,
          pricing: { prompt: '0.000001', completion: '0.000002' },
          architecture: { modality: 'text->text' },
        },
        {
          id: 'openai/gpt-x-test:batch',
          name: 'GPT X Test (batch)',
          context_length: 128000,
          pricing: { prompt: '0.0000005', completion: '0.000001' },
          architecture: { modality: 'text->text' },
        },
        {
          id: 'openai/gpt-x-test:free',
          name: 'GPT X Test (free)',
          context_length: 128000,
          pricing: { prompt: '0', completion: '0' },
          architecture: { modality: 'text->text' },
        },
      ]),
      hubs: clone(hubs),
      models: clone(models),
      briefings: clone(briefings),
      now: new Date('2026-12-12T00:00:00Z'),
    });
    assert.deepEqual(report.addedModelIds, ['openai-gpt-x-test']);
    assert.equal(outModels.some((m) => m.id === 'openai-gpt-x-test-batch'), false);
    assert.equal(outModels.some((m) => m.apiModelId === 'openai/gpt-x-test:free'), false);
    // 공식가 null인 자동 편입 스텁은 개별 브리핑을 만들지 않는다
    assert.equal(
      outBriefings.some((b) => b.type === 'new-model' && b.relatedModelIds.includes('openai-gpt-x-test')),
      false
    );
    BriefingsDatasetSchema.parse(outBriefings);
  });

  it('still refreshes an existing curated model whose api id is itself a :free variant', async () => {
    const { models: outModels, briefings: outBriefings, report } = await runSync({
      dryRun: true,
      fetchFn: catalogFetchWith([
        {
          id: 'meta/muse-ember-1.1:free',
          name: 'Muse Ember 1.1',
          context_length: 200000,
          pricing: { prompt: '0.0000001', completion: '0.0000002' },
          architecture: { modality: 'text->text' },
        },
      ]),
      hubs: clone(hubs),
      models: clone(models),
      briefings: clone(briefings),
      now: new Date('2026-12-12T00:00:00Z'),
    });
    assert.ok(report.updatedModelIds.includes('meta-muse-ember-1.1'));
    const muse = outModels.find((m) => m.id === 'meta-muse-ember-1.1')!;
    const route = muse.hubPricing.find((r) => r.hubId === 'openrouter')!;
    assert.equal(route.inputPer1M, 0.1);
    assert.equal(route.outputPer1M, 0.2);
    const priceBriefing = outBriefings.find((b) => b.relatedModelIds.includes('meta-muse-ember-1.1') && b.id.startsWith('brief-2026-12-12-'));
    assert.ok(priceBriefing);
    assert.equal(priceBriefing.id, 'brief-2026-12-12-meta-muse-ember-1-1-price');
    BriefingsDatasetSchema.parse(outBriefings);
  });
});

describe('anomaly guard', () => {
  it('flags >=50% price jumps', () => {
    const before = clone(models);
    const after = clone(models) as Model[];
    const target = after.find((m) => m.id === 'glm-5.3-flash')!;
    // 급변 탐지는 공식가가 아닌 OpenRouter 라우트 가격 기준이다
    const route = target.hubPricing.find((r) => r.hubId === 'openrouter')!;
    route.outputPer1M = (route.outputPer1M ?? 0.18) * 3;
    const jumps = detectPriceJumps(before, after);
    assert.equal(jumps.length, 1);
    assert.equal(jumps[0].field, 'outputPer1M');
  });

  it('review gate triggers on jumps, mass change, retired', () => {
    assert.equal(
      evaluateReviewGate({ priceJumps: [{ modelId: 'x', field: 'inputPer1M', before: 1, after: 2, changePercent: 100 }], retiredTransitions: [], changedCount: 1, totalCount: 100 }).requiresReview,
      true
    );
    assert.equal(
      evaluateReviewGate({ priceJumps: [], retiredTransitions: [], changedCount: 31, totalCount: 100 }).requiresReview,
      true
    );
    assert.equal(
      evaluateReviewGate({ priceJumps: [], retiredTransitions: ['y'], changedCount: 1, totalCount: 100 }).requiresReview,
      true
    );
    assert.equal(
      evaluateReviewGate({ priceJumps: [], retiredTransitions: [], changedCount: 3, totalCount: 100 }).requiresReview,
      false
    );
  });
});

describe('network failure isolation', () => {
  it('sync keeps existing data intact when every fetch fails (dry-run)', async () => {
    const failingFetch = async () => {
      throw new Error('ECONNRESET simulated outage');
    };
    const beforeHubs = clone(hubs);
    const beforeModels = clone(models);
    const { report, hubs: outHubs, models: outModels } = await runSync({
      dryRun: true,
      fetchFn: failingFetch,
      hubs: clone(hubs),
      models: clone(models),
      briefings: clone(briefings),
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.deepEqual(outHubs, beforeHubs);
    assert.deepEqual(outModels, beforeModels);
    assert.ok(report.failures.length >= 1);
    assert.equal(report.addedModelIds.length, 0);
  });

  it('discover --offline returns empty candidates without touching network', async () => {
    const report = await runDiscover({
      dryRun: true,
      offline: true,
      hubs: clone(hubs),
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.equal(report.candidates.length, 0);
    assert.equal(report.failures.length, 0);
  });

  it('discover isolates GitHub search failures', async () => {
    const failingFetch = async () => {
      throw new Error('429 rate limited (simulated)');
    };
    const report = await runDiscover({
      dryRun: true,
      fetchFn: failingFetch,
      hubs: clone(hubs),
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.ok(report.failures.length >= 3); // 3 topics attempted & isolated
    assert.equal(report.candidates.length, 0);
  });
});

describe('discover parsing', () => {
  it('skips repos already in hubs.json', () => {
    const existingSlugs = new Set(hubs.map((h) => h.id));
    const existingRepos = new Set(
      hubs.map((h) => h.githubRepo).filter((r): r is string => Boolean(r)).map((r) => r.toLowerCase())
    );
    const found = parseGithubSearch(
      {
        items: [
          {
            full_name: 'sst/opencode',
            html_url: 'https://github.com/sst/opencode',
            homepage: 'https://opencode.ai',
            stargazers_count: 99999,
            license: { spdx_id: 'MIT' },
          },
          {
            full_name: 'someone/new-agent',
            html_url: 'https://github.com/someone/new-agent',
            homepage: null,
            stargazers_count: 1234,
            license: { spdx_id: 'MIT' },
          },
        ],
      },
      existingSlugs,
      existingRepos,
      '2026-12-10T00:00:00Z',
      'coding-agent'
    );
    assert.equal(found.length, 1);
    assert.equal(found[0].slug, 'new-agent');
  });

  it('extracts github repos from partner docs html', () => {
    const repos = extractGithubReposFromHtml(
      '<a href="https://github.com/foo/bar-baz">x</a> https://github.com/acme/llm-gateway-y'
    );
    assert.deepEqual(repos.sort(), ['acme/llm-gateway-y', 'foo/bar-baz']);
  });
});

describe('evidence quote verification', () => {
  it('tolerates HTML entity, whitespace, thousand-separator and punctuation differences', () => {
    const source =
      'Token&nbsp;markup: 5 % &amp; top-up fee applies per 1,000 requests (see pricing page).';
    assert.equal(verifyEvidenceQuote(source, 'Token markup: 5% & top-up fee applies per 1000 requests'), true);
  });

  it('tolerates minor edits via 5-word shingles but rejects fabricated quotes', () => {
    const source = 'the official pricing shows input at $0.15 per one million tokens for this model tier';
    assert.equal(
      verifyEvidenceQuote(source, 'official pricing shows input at $0.15 per one million tokens'),
      true
    );
    assert.equal(verifyEvidenceQuote(source, 'input is completely free for all users forever'), false);
    assert.equal(normalizeEvidenceText('A&amp;B&#160;C'), 'a b c');
  });
});
