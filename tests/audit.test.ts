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
            url.includes('orcarouter')
              ? []
              : [
                  {
                    id: 'z-ai/glm-5.3-flash',
                    name: 'Z.ai: GLM 5.3 Flash',
                    context_length: 1048576,
                    pricing: { prompt: '0.000000042', completion: '0.000000184' },
                    top_provider: { max_completion_tokens: 131072 },
                  },
                ],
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
});
