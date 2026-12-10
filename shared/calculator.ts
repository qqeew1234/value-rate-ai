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
    // caution/retired 모델은 추천 대상에서 제외 (검증 활성만 계산)
    if (model.status !== 'active') continue;
    if (input.modality !== 'all' && model.modality !== input.modality) continue;
    // 요청 1건의 입력/출력이 모델 한도를 넘으면 물리적으로 불가능한 조합이라 제외
    if (model.contextWindow !== null && avgInputTokens > model.contextWindow) continue;
    if (model.maxOutputTokens !== null && avgOutputTokens > model.maxOutputTokens) continue;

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
      if (!hub || hub.status !== 'active') continue;

      // 충전 수수료를 모르는(null) 허브는 실제 청구액을 확정할 수 없어 추천에서 제외한다.
      // (미확인을 0원으로 둔갑시키지 않음)
      if (hub.pricing.topupFeePercent === null || hub.pricing.topupFixedFeeUsd === null) continue;
      if (
        hub.pricing.billingUnit === 'subscription' &&
        hub.pricing.subscriptionMonthlyUsd === null
      ) {
        continue;
      }

      // any-openai 우회 제거: 선택한 에이전트와 실제 호환되는 허브만 통과시킨다
      if (
        input.preferredAgent !== 'all' &&
        !hub.compatibleAgents.includes(input.preferredAgent) &&
        hub.id !== input.preferredAgent
      ) {
        continue;
      }

      const hubTokenCostUsd =
        monthlyInputMillions * route.inputPer1M +
        monthlyOutputMillions * route.outputPer1M;

      // 부호 있는 델타: 허브가 공식가보다 싸면 음수(할인)가 그대로 남는다
      const markupDeltaUsd =
        officialBaseCostUsd !== null ? hubTokenCostUsd - officialBaseCostUsd : 0;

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
