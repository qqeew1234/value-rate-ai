import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { HubsDatasetSchema, ModelsDatasetSchema } from '../shared/schema.ts';
import {
  normalizeModelName,
  parseOpenRouterCatalog,
  parseOrcaCatalog,
  parseOpenCodeCatalog,
  parseSambaCatalog,
  parseKiloCatalog,
  parseGenericCatalog,
  runAudit,
} from '../scripts/audit.ts';

const hubs = HubsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/hubs.json'), 'utf-8'))
);
const models = ModelsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/models.json'), 'utf-8'))
);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

describe('normalizeModelName', () => {
  it('strips provider prefix, (free) and punctuation', () => {
    assert.equal(normalizeModelName('Meta: Muse Ember 1.1 (free)', 'meta'), 'muse ember 1 1');
    assert.equal(normalizeModelName('Meta Muse Ember 1.1', 'Meta AI'), 'muse ember 1 1');
    assert.equal(normalizeModelName('oc-glm-5-4-economy'), 'oc glm 5 4 economy');
  });
});

describe('catalog parsing', () => {
  it('parses OpenRouter per-token prices to per-1M', () => {
    const entries = parseOpenRouterCatalog({
      data: [
        {
          id: 'meta/muse-ember-1.1:free',
          name: 'Meta: Muse Ember 1.1 (free)',
          context_length: 1048576,
          pricing: { prompt: '0', completion: '0' },
          top_provider: { max_completion_tokens: 524288 },
        },
        {
          id: 'meta/muse-ember',
          name: 'Meta: Muse Ember',
          context_length: 1048576,
          pricing: { prompt: '0.0000001', completion: '0.0000005', input_cache_read: '0.000000004' },
          top_provider: { max_completion_tokens: 943718 },
        },
      ],
    });
    assert.equal(entries[0].inputPer1M, 0);
    assert.equal(entries[1].inputPer1M, 0.1);
    assert.equal(entries[1].outputPer1M, 0.5);
    assert.equal(entries[1].cachedInputPer1M, 0.004);
  });

  it('parses OrcaRouter per-million prices and tolerates alias entries without pricing', () => {
    const entries = parseOrcaCatalog({
      data: [
        {
          id: 'z-ai/glm-5.3-flash',
          name: 'Z.ai: GLM 5.3 Flash',
          context_length: 1000000,
          pricing: { prompt_per_million: '0.150000', completion_per_million: '0.500000' },
        },
        { id: 'oc-glm-5-4-economy', owned_by: 'orcarouter' },
      ],
    });
    assert.equal(entries[0].inputPer1M, 0.15);
    assert.equal(entries[1].apiModelId, 'oc-glm-5-4-economy');
    assert.equal(entries[1].inputPer1M, null);
  });

  it('parses OpenCode Zen catalog (cost.text prices are per-1M USD)', () => {
    const entries = parseOpenCodeCatalog({
      data: [
        {
          id: 'deepseek-v4.1-flash',
          canonical_id: 'deepseek/deepseek-v4.1-flash-1017',
          name: 'DeepSeek V4.1 Flash 1017',
          limit: { context: 1000000, output: 384000 },
          cost: {
            text: {
              input: { price: 0.12, cache: { read: 0.0024 } },
              output: { price: 0.48 },
            },
          },
        },
        {
          id: 'muse-ember-1.1-free',
          name: 'Muse Ember 1.1 Free',
          limit: { context: 1048576, output: 270000 },
          cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        },
      ],
    });
    assert.equal(entries[0].inputPer1M, 0.12);
    assert.equal(entries[0].outputPer1M, 0.48);
    assert.equal(entries[0].contextWindow, 1000000);
    assert.equal(entries[0].canonicalSlug, 'deepseek/deepseek-v4.1-flash-1017');
    assert.equal(entries[1].inputPer1M, 0);
  });

  it('parses SambaNova catalog (per-token string prices converted to per-1M)', () => {
    const entries = parseSambaCatalog({
      data: [
        {
          id: 'GLM-5.3',
          context_length: 131072,
          max_completion_tokens: 131072,
          pricing: { prompt: '0.00000280', completion: '0.00000880', input_cache_read: '0.00000014' },
        },
      ],
    });
    assert.equal(entries[0].inputPer1M, 2.8);
    assert.equal(entries[0].outputPer1M, 8.8);
    assert.equal(entries[0].cachedInputPer1M, 0.14);
  });

  it('parses Kilo Code catalog (top-level array, per-1M string prices)', () => {
    const entries = parseKiloCatalog([
      {
        id: 'uuid-1',
        openrouterId: 'deepseek/deepseek-v4.1-flash',
        slug: 'deepseek-deepseek-v4-1-flash',
        name: 'DeepSeek: DeepSeek V4.1 Flash ($)',
        priceInput: '0.120000',
        priceOutput: '0.480000',
        contextLength: 1048576,
        maxOutputTokens: 393216,
      },
      { id: 'uuid-2', slug: 'no-price-model', name: 'No Price', priceInput: null, priceOutput: null },
    ]);
    assert.equal(entries[0].apiModelId, 'deepseek/deepseek-v4.1-flash');
    assert.equal(entries[0].inputPer1M, 0.12);
    assert.equal(entries[0].contextWindow, 1048576);
    assert.equal(entries[1].inputPer1M, null);
  });

  it('generic catalog parser distinguishes per-token vs per-1M prices by magnitude', () => {
    const entries = parseGenericCatalog({
      data: [
        {
          id: 'llama-test',
          context_window: 131072,
          pricing: { prompt: '0.00000015', completion: '0.0000005' },
        },
        {
          id: 'qwen-test',
          context_length: 1000000,
          pricing: { prompt_per_million: '0.15', completion_per_million: '0.47' },
        },
        {
          id: 'big-test',
          pricing: { prompt: '0.15', completion: '0.5' },
        },
      ],
    });
    assert.equal(entries[0].inputPer1M, 0.15);
    assert.equal(entries[1].inputPer1M, 0.15);
    assert.equal(entries[2].inputPer1M, 0.15);
    assert.equal(entries[0].contextWindow, 131072);
  });
});

describe('bulk audit matching', () => {
  it('matches by normalized name even when apiModelId is wrong (seed-rot case)', async () => {
    const fakeFetch = async (url: string) =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'meta/muse-ember',
              canonical_slug: 'meta/muse-ember-20261109',
              name: 'Meta: Muse Ember',
              context_length: 1048576,
              pricing: { prompt: '0.0000001', completion: '0.0000005' },
              top_provider: { max_completion_tokens: 943718 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    const wrongIdModel = clone(
      models.find((m) => m.id === 'meta-muse-ember-1.1')!
    );
    wrongIdModel.apiModelId = 'meta-llama/muse-ember-1.1'; // 틀린 옛 시드 ID
    wrongIdModel.name = 'Meta Muse Ember';
    wrongIdModel.provider = 'Meta AI';
    const { report } = await runAudit({
      fetchFn: fakeFetch,
      models: [wrongIdModel],
      hubs: clone(hubs),
      now: new Date('2026-12-10T00:00:00Z'),
    });
    const result = report.results[0];
    assert.ok(result.foundIn.includes('openrouter'));
    assert.equal(result.matchedApiId.openrouter, 'meta/muse-ember');
  });

  it('offline audit reports not-found without network', async () => {
    const { report } = await runAudit({
      offline: true,
      models: clone(models).slice(0, 2),
      hubs: clone(hubs),
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.equal(report.summary.notFound, 2);
    assert.equal(report.summary.ok, 0);
    // 문서 감사도 오프라인에서는 ok=false로 명시된다
    assert.equal(report.docCoverage.length, 2);
    assert.ok(report.docCoverage.every((d) => !d.ok));
  });

  it('skips authenticated sources (Groq/Cerebras) when API keys are not set', async () => {
    const savedGroq = process.env.GROQ_API_KEY;
    const savedCerebras = process.env.CEREBRAS_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.CEREBRAS_API_KEY;
    try {
      const mockFetch = async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      const { report } = await runAudit({
        fetchFn: mockFetch,
        models: clone(models),
        hubs: clone(hubs),
        now: new Date('2026-12-10T00:00:00Z'),
      });
      const groq = report.sources.find((s) => s.hubId === 'groq')!;
      assert.equal(groq.ok, false);
      assert.match(groq.error ?? '', /미설정/);
      const groqCoverage = report.coverage.find((c) => c.hubId === 'groq')!;
      assert.equal(groqCoverage.routesChecked, 0);
      assert.ok(groqCoverage.routesTotal >= 1);
    } finally {
      if (savedGroq !== undefined) process.env.GROQ_API_KEY = savedGroq;
      if (savedCerebras !== undefined) process.env.CEREBRAS_API_KEY = savedCerebras;
    }
  });

  it('free-variant catalog entry must not overwrite a priced route in fix mode', async () => {
    const rootDir = mkdtempSync(resolve(tmpdir(), 'vr-audit-'));
    const model = clone(models.find((m) => m.id === 'meta-muse-ember-1.1')!);
    model.apiModelId = 'meta/muse-ember-1.1';
    model.hubPricing = [
      {
        hubId: 'openrouter',
        inputPer1M: 0.1,
        outputPer1M: 0.5,
        freeTierAvailable: false,
        available: true,
        note: '유료 라우트 (테스트)',
      },
    ];
    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'meta/muse-ember-1.1:free',
              name: 'Meta: Muse Ember 1.1 (free)',
              context_length: 1048576,
              pricing: { prompt: '0', completion: '0' },
              top_provider: { max_completion_tokens: 524288 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    const { report, models: fixed } = await runAudit({
      fix: true,
      fetchFn: mockFetch,
      models: [model],
      hubs: clone(hubs),
      rootDir,
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.equal(fixed[0].hubPricing[0].inputPer1M, 0.1);
    assert.equal(fixed[0].hubPricing[0].outputPer1M, 0.5);
    assert.ok(report.results[0].mismatches.some((m) => m.field === 'routePrice'));
  });

  it('single-catalog price must not be promoted to official pricing in fix mode', async () => {
    const rootDir = mkdtempSync(resolve(tmpdir(), 'vr-audit-'));
    const model = clone(models.find((m) => m.id === 'glm-5.3-flash')!);
    const officialBefore = model.officialPricing.inputPer1M;
    const mockFetch = async (url: string) =>
      new Response(
        JSON.stringify({
          data:
            url.includes('openrouter.ai')
              ? [
                  {
                    id: 'z-ai/glm-5.3-flash',
                    name: 'Z.ai: GLM 5.3 Flash',
                    context_length: 1048576,
                    pricing: { prompt: '0.000000042', completion: '0.000000184' },
                    top_provider: { max_completion_tokens: 131072 },
                  },
                ]
              : [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    const { models: fixed } = await runAudit({
      fix: true,
      fetchFn: mockFetch,
      models: [model],
      hubs: clone(hubs),
      rootDir,
      now: new Date('2026-12-10T00:00:00Z'),
    });
    // 라우트는 실측으로 갱신되지만 공식가는 단일 소스로 확정되지 않는다
    assert.equal(fixed[0].officialPricing.inputPer1M, officialBefore);
    assert.equal(fixed[0].hubPricing.find((r) => r.hubId === 'openrouter')!.inputPer1M, 0.042);
  });

  it('matches OpenCode Zen entries whose id has no provider prefix (provider-strip asymmetry)', async () => {
    const model = clone(models.find((m) => m.id === 'deepseek-v4.1-flash')!);
    const mockFetch = async (url: string) =>
      new Response(
        JSON.stringify({
          data:
            url.includes('opencode.ai')
              ? [
                  {
                    id: 'deepseek-v4.1-flash',
                    canonical_id: 'deepseek/deepseek-v4.1-flash-1017',
                    name: 'DeepSeek V4.1 Flash 1017',
                    limit: { context: 1000000, output: 384000 },
                    cost: {
                      text: {
                        input: { price: 0.12 },
                        output: { price: 0.48 },
                      },
                    },
                  },
                ]
              : [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    const { report } = await runAudit({
      fetchFn: mockFetch,
      models: [model],
      hubs: clone(hubs),
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.ok(report.results[0].foundIn.includes('opencode'));
    assert.equal(report.results[0].matchedApiId.opencode, 'deepseek-v4.1-flash');
    assert.ok(report.coverage.some((c) => c.hubId === 'opencode' && c.modelsFound >= 1));
  });
});
