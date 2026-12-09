import type { Hub, Model, ModelModality } from './schema';

export interface CalculatorInput {
  monthlyRequests: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  preferredAgent: string; // 'all' or agent slug
  modality: 'all' | ModelModality;
}

export interface CostEstimateRow {
  modelId: string;
  modelName: string;
  provider: string;
  modality: ModelModality;
  contextWindow: number | null;
  hubId: string;
  hubName: string;
  hubZeroMarkup: boolean;
  freeTierAvailable: boolean;
  monthlyInputMillions: number;
  monthlyOutputMillions: number;
  officialBaseCostUsd: number | null;
  hubTokenCostUsd: number;
  markupDeltaUsd: number;
  topupFeeUsd: number;
  subscriptionCostUsd: number;
  totalMonthlyUsd: number;
  effectiveMarkupPercent: number | null;
  routeNote: string | null;
}

/**
 * 월간 요청 수·평균 입출력 토큰·선호 에이전트 기준으로
 * 모델 × 허브 조합별 실제 월 예상 청구액(마크업·충전 수수료 포함)을 최저가 순으로 계산한다.
 */
export function calculateMonthlyEstimates(
  models: Model[],
  hubs: Hub[],
  input: CalculatorInput
): CostEstimateRow[] {
  const hubMap = new Map<string, Hub>(hubs.map((h) => [h.id, h]));
  const monthlyRequests = Math.max(0, input.monthlyRequests);
  const avgInputTokens = Math.max(0, input.avgInputTokens);
  const avgOutputTokens = Math.max(0, input.avgOutputTokens);

  const monthlyInputMillions = (monthlyRequests * avgInputTokens) / 1_000_000;
  const monthlyOutputMillions = (monthlyRequests * avgOutputTokens) / 1_000_000;

  const results: CostEstimateRow[] = [];

  for (const model of models) {
    if (model.status === 'retired') continue;
    if (input.modality !== 'all' && model.modality !== input.modality) continue;

    const hasOfficial =
      model.officialPricing.inputPer1M !== null &&
      model.officialPricing.outputPer1M !== null;
    const officialBaseCostUsd = hasOfficial
      ? monthlyInputMillions * (model.officialPricing.inputPer1M as number) +
        monthlyOutputMillions * (model.officialPricing.outputPer1M as number)
      : null;

    for (const route of model.hubPricing) {
      if (!route.available) continue;
      if (route.inputPer1M === null || route.outputPer1M === null) continue;

      const hub = hubMap.get(route.hubId);
      if (!hub || hub.status === 'retired') continue;

      if (
        input.preferredAgent !== 'all' &&
        !hub.compatibleAgents.includes(input.preferredAgent) &&
        !hub.compatibleAgents.includes('any-openai') &&
        hub.id !== input.preferredAgent
      ) {
        continue;
      }

      const hubTokenCostUsd =
        monthlyInputMillions * route.inputPer1M +
        monthlyOutputMillions * route.outputPer1M;

      const markupDeltaUsd =
        officialBaseCostUsd !== null
          ? Math.max(0, hubTokenCostUsd - officialBaseCostUsd)
          : 0;

      const topupPercent = hub.pricing.topupFeePercent ?? 0;
      const topupFixed = hub.pricing.topupFixedFeeUsd ?? 0;
      const topupFeeUsd =
        hubTokenCostUsd > 0
          ? hubTokenCostUsd * (topupPercent / 100) + topupFixed
          : 0;

      const subscriptionCostUsd =
        hub.pricing.billingUnit === 'subscription'
          ? (hub.pricing.subscriptionMonthlyUsd ?? 0)
          : 0;

      const totalMonthlyUsd =
        hubTokenCostUsd + topupFeeUsd + subscriptionCostUsd;

      const effectiveMarkupPercent =
        officialBaseCostUsd !== null && officialBaseCostUsd > 0
          ? ((totalMonthlyUsd - officialBaseCostUsd) / officialBaseCostUsd) * 100
          : null;

      results.push({
        modelId: model.id,
        modelName: model.name,
        provider: model.provider,
        modality: model.modality,
        contextWindow: model.contextWindow,
        hubId: hub.id,
        hubName: hub.name,
        hubZeroMarkup: hub.attributes.zeroMarkup,
        freeTierAvailable: route.freeTierAvailable,
        monthlyInputMillions,
        monthlyOutputMillions,
        officialBaseCostUsd,
        hubTokenCostUsd,
        markupDeltaUsd,
        topupFeeUsd,
        subscriptionCostUsd,
        totalMonthlyUsd,
        effectiveMarkupPercent,
        routeNote: route.note,
      });
    }
  }

  return results.sort((a, b) => {
    if (a.totalMonthlyUsd !== b.totalMonthlyUsd) {
      return a.totalMonthlyUsd - b.totalMonthlyUsd;
    }
    return Number(b.hubZeroMarkup) - Number(a.hubZeroMarkup);
  });
}
