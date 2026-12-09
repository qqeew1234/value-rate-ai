import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HubsDatasetSchema,
  ModelsDatasetSchema,
  isFirstPartyUrl,
  FirstPartyUrlSchema,
} from '../shared/schema.ts';
import { calculateMonthlyEstimates } from '../shared/calculator.ts';

const hubs = HubsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/hubs.json'), 'utf-8'))
);
const models = ModelsDatasetSchema.parse(
  JSON.parse(readFileSync(resolve(process.cwd(), 'data/models.json'), 'utf-8'))
);

describe('1st-party whitelist', () => {
  it('allows official domains', () => {
    assert.equal(isFirstPartyUrl('https://openrouter.ai/api/v1/models'), true);
    assert.equal(isFirstPartyUrl('https://ai.google.dev/gemini-api/docs/pricing'), true);
    assert.equal(isFirstPartyUrl('https://github.com/sst/opencode/releases'), true);
  });

  it('rejects secondary blog/community and http', () => {
    assert.equal(isFirstPartyUrl('https://medium.com/some-post'), false);
    assert.equal(isFirstPartyUrl('https://velog.io/post'), false);
    assert.equal(isFirstPartyUrl('http://openrouter.ai/api/v1/models'), false);
    assert.equal(FirstPartyUrlSchema.safeParse('https://dev.to/x').success, false);
  });

  it('every seed record has non-empty sourceUrls and lastVerifiedAt', () => {
    for (const h of hubs) {
      assert.ok(h.sourceUrls.length >= 1, h.id);
      assert.ok(h.lastVerifiedAt, h.id);
    }
    for (const m of models) {
      assert.ok(m.sourceUrls.length >= 1, m.id);
      assert.ok(m.lastVerifiedAt, m.id);
    }
  });
});

describe('cost calculator', () => {
  const input = {
    monthlyRequests: 10000,
    avgInputTokens: 10000, // 100M / month
    avgOutputTokens: 2000, // 20M / month
    preferredAgent: 'all',
    modality: 'text-coding' as const,
  };

  it('OrcaRouter route is pure official cost (0% markup, 0% topup)', () => {
    const rows = calculateMonthlyEstimates(models, hubs, input);
    const orca = rows.find((r) => r.modelId === 'glm-5.3-flash' && r.hubId === 'orcarouter');
    assert.ok(orca);
    // 하드코딩 단가가 아닌 데이터의 라우트 단가로 기대값을 계산한다 (시드 단가가 바뀌어도 깨지지 않게)
    const route = models
      .find((m) => m.id === 'glm-5.3-flash')!
      .hubPricing.find((r) => r.hubId === 'orcarouter')!;
    const expected = 100 * route.inputPer1M! + 20 * route.outputPer1M!;
    assert.equal(Math.round(orca.hubTokenCostUsd * 100) / 100, Math.round(expected * 100) / 100);
    assert.equal(orca.topupFeeUsd, 0);
    assert.equal(Math.round(orca.totalMonthlyUsd * 100) / 100, Math.round(expected * 100) / 100);
  });

  it('OpenRouter topup fee = hub record % + fixed fee applied to token cost', () => {
    const rows = calculateMonthlyEstimates(models, hubs, input);
    const or = rows.find((r) => r.modelId === 'glm-5.3-flash' && r.hubId === 'openrouter');
    assert.ok(or);
    const hub = hubs.find((h) => h.id === 'openrouter')!;
    const expectedTopup =
      or.hubTokenCostUsd * ((hub.pricing.topupFeePercent ?? 0) / 100) +
      (hub.pricing.topupFixedFeeUsd ?? 0);
    assert.equal(Math.round(or.topupFeeUsd * 1000) / 1000, Math.round(expectedTopup * 1000) / 1000);
  });

  it('Kilo Code route reflects +5% token markup in route price', () => {
    const rows = calculateMonthlyEstimates(models, hubs, input);
    const kilo = rows.find((r) => r.modelId === 'glm-5.3-flash' && r.hubId === 'kilo-code');
    assert.ok(kilo);
    assert.equal(Math.round(kilo.hubTokenCostUsd * 100) / 100, 26.25);
  });

  it('results are sorted lowest-first and skip retired hubs', () => {
    const rows = calculateMonthlyEstimates(models, hubs, input);
    for (let i = 1; i < rows.length; i++) {
      assert.ok(rows[i - 1].totalMonthlyUsd <= rows[i].totalMonthlyUsd);
    }
    assert.ok(rows.every((r) => r.hubId !== 'github-models'));
    // Muse Ember 1.1은 OpenRouter :free 변형만 검증됐으므로 월 청구액 $0로 계산된다
    assert.ok(rows.filter((r) => r.modelId === 'meta-muse-ember-1.1').every((r) => r.totalMonthlyUsd === 0));
  });

  it('preferred agent filter still allows any-openai hubs', () => {
    const rows = calculateMonthlyEstimates(models, hubs, {
      ...input,
      preferredAgent: 'opencode',
    });
    assert.ok(rows.length > 0);
    assert.ok(rows.some((r) => r.hubId === 'orcarouter'));
  });
});
