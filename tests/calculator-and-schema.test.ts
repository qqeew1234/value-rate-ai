import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HubSchema,
  HubsDatasetSchema,
  ModelSchema,
  ModelsDatasetSchema,
  isFirstPartyUrl,
  FirstPartyUrlSchema,
} from '../shared/schema.ts';
import { calculateMonthlyEstimates } from '../shared/calculator.ts';
import { formatFeeDeltaLabel, formatUsdRate, splitInlineCode } from '../src/lib/format.ts';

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

  it('Kilo Code route reflects its catalog route price', () => {
    const rows = calculateMonthlyEstimates(models, hubs, input);
    const kilo = rows.find((r) => r.modelId === 'glm-5.3-flash' && r.hubId === 'kilo-code');
    assert.ok(kilo);
    const route = models
      .find((m) => m.id === 'glm-5.3-flash')!
      .hubPricing.find((r) => r.hubId === 'kilo-code')!;
    const expected = 100 * route.inputPer1M! + 20 * route.outputPer1M!;
    assert.equal(Math.round(kilo.hubTokenCostUsd * 100) / 100, Math.round(expected * 100) / 100);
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

  it('excludes hubs whose topup fee is unknown (null) instead of treating it as 0', () => {
    const cloned = JSON.parse(JSON.stringify(hubs));
    const orca = cloned.find((h: { id: string }) => h.id === 'orcarouter');
    orca.pricing.topupFeePercent = null;
    orca.pricing.topupFixedFeeUsd = null;
    const rows = calculateMonthlyEstimates(models, cloned, input);
    assert.ok(rows.every((r) => r.hubId !== 'orcarouter'));
  });

  it('excludes caution hubs/models and impossible context/output combinations', () => {
    const clonedHubs = JSON.parse(JSON.stringify(hubs));
    clonedHubs.find((h: { id: string }) => h.id === 'groq').status = 'caution';
    clonedHubs.find((h: { id: string }) => h.id === 'groq').cautionReason = '제한 (테스트)';
    const rows = calculateMonthlyEstimates(models, clonedHubs, input);
    assert.ok(rows.every((r) => r.hubId !== 'groq'));

    // 컨텍스트 초과 조합은 제외된다 — 데이터셋 규모와 무관하게 합성 케이스로 고정한다
    const synthetic = JSON.parse(JSON.stringify(models.find((m) => m.modality === 'text-coding')!));
    synthetic.contextWindow = 1000;
    const impossible = calculateMonthlyEstimates([synthetic], hubs, {
      ...input,
      avgInputTokens: 2000,
    });
    assert.equal(impossible.length, 0);
  });

  it('markupDelta is signed (hub cheaper than official stays negative)', () => {
    const rows = calculateMonthlyEstimates(models, hubs, input);
    const or = rows.find((r) => r.modelId === 'glm-5.3-flash' && r.hubId === 'openrouter');
    assert.ok(or);
    if (or.officialBaseCostUsd !== null) {
      assert.ok(or.markupDeltaUsd < 0);
    }
  });
});

describe('schema cross-field invariants', () => {
  it('rejects zeroMarkup=true with non-zero markup percent', () => {
    const bad = JSON.parse(JSON.stringify(hubs.find((h) => h.id === 'orcarouter')));
    bad.pricing.tokenMarkupPercent = 5;
    assert.equal(HubSchema.safeParse(bad).success, false);
  });

  it('rejects available route with null price', () => {
    const bad = JSON.parse(JSON.stringify(models[0]));
    bad.hubPricing[0].inputPer1M = null;
    assert.equal(ModelSchema.safeParse(bad).success, false);
  });

  it('rejects caution status without cautionReason', () => {
    const bad = JSON.parse(JSON.stringify(models[0]));
    bad.status = 'caution';
    bad.cautionReason = null;
    assert.equal(ModelSchema.safeParse(bad).success, false);
  });
});

describe('formatUsdRate precision & UI formatting', () => {
  it('keeps enough digits for sub-cent rates and hides raw (null) in UI', () => {
    assert.match(formatUsdRate(0.042), /0\.042/);
    assert.match(formatUsdRate(0.0019), /0\.0019/);
    assert.match(formatUsdRate(0.15), /0\.15/);
    assert.equal(formatUsdRate(null), '미공개');
  });

  it('formats negative fee delta without double negative', () => {
    assert.equal(formatFeeDeltaLabel(-47.72), '공식가 대비 $47.72 저렴');
    assert.equal(formatFeeDeltaLabel(0), '$0.00 (0%)');
    assert.equal(formatFeeDeltaLabel(3.48), '+$3.48');
  });

  it('splits inline backtick code spans cleanly', () => {
    assert.deepEqual(splitInlineCode('계정의 `:free` 모델'), [
      { text: '계정의 ', isCode: false },
      { text: ':free', isCode: true },
      { text: ' 모델', isCode: false },
    ]);
  });
});
