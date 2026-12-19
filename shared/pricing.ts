import type { Model as ModelT, TaskPreset } from './schema';

/**
 * 작업 1회당 가성비(Cost per Task) 계산 유틸
 *
 * 공식:
 * Cost per Task = (inputTokens * inputPer1M + cachedInputTokens * cachedInputPer1M + outputTokens * outputPer1M) / 1_000_000
 * 캐시 단가(cachedInputPer1M)를 지원하지 않는 모델은 캐시 입력분도 inputPer1M으로 과금한다.
 * 공식 단가가 하나라도 null(미공개)이면 null을 반환하며 UI에서는 미공개로 표기한다 (추측 금지).
 */

export interface TaskCostInput {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export function effectiveCachedInputRate(model: ModelT): number | null {
  const official = model.officialPricing;
  if (official.inputPer1M === null) return null;
  return official.cachedInputPer1M ?? official.inputPer1M;
}

export function costPerTaskUsd(
  model: ModelT,
  task: TaskCostInput
): number | null {
  const p = model.officialPricing;
  if (p.inputPer1M === null || p.outputPer1M === null) return null;
  const cachedRate = effectiveCachedInputRate(model);
  if (cachedRate === null) return null;

  const inputUsd = task.inputTokens * p.inputPer1M;
  const cachedUsd = task.cachedInputTokens * cachedRate;
  const outputUsd = task.outputTokens * p.outputPer1M;
  return (inputUsd + cachedUsd + outputUsd) / 1_000_000;
}

export function costPerTaskFromPreset(model: ModelT, preset: TaskPreset): number | null {
  return costPerTaskUsd(model, {
    inputTokens: preset.inputTokens,
    cachedInputTokens: preset.cachedInputTokens,
    outputTokens: preset.outputTokens,
  });
}

/**
 * 배치 API 할인(batchDiscountPercent) 적용 시 작업당 비용 (null이면 미공개)
 */
export function batchCostPerTaskUsd(
  model: ModelT,
  task: TaskCostInput
): number | null {
  const base = costPerTaskUsd(model, task);
  if (base === null) return null;
  const discount = model.officialPricing.batchDiscountPercent;
  if (discount === null || discount <= 0) return base;
  return base * (1 - discount / 100);
}

/**
 * 월간 API 종량제 예상액 = 작업당 비용 × 월간 실행 횟수
 * (runsPerMonth 가정치는 프리셋 light/heavy 중 선택)
 */
export function monthlyApiCostUsd(
  model: ModelT,
  task: TaskCostInput,
  runsPerMonth: number
): number | null {
  const perTask = costPerTaskUsd(model, task);
  if (perTask === null) return null;
  return perTask * runsPerMonth;
}

/**
 * 프리셋별 지능 점수 선택 매핑
 */
export function intelligenceForPreset(
  model: ModelT,
  presetId: string
): number | null {
  const b = model.benchmarks;
  if (!b) return null;
  if (presetId === 'coding') return b.coding ?? b.general;
  if (presetId === 'reasoning') return b.reasoning ?? b.general;
  return b.general;
}

/**
 * 가성비 지수 (ValueRate Score)
 * valueScore = Math.pow(intelligence, 1.8) / Math.log10(costPerTask * 10000 + 10)
 */
export function computeValueRateScore(
  intelligence: number | null,
  costPerTask: number | null
): number | null {
  if (intelligence === null || costPerTask === null) return null;
  if (intelligence <= 0 || costPerTask < 0) return null;
  return Math.pow(intelligence, 1.8) / Math.log10(costPerTask * 10000 + 10);
}

export function valueRateScoreForPreset(
  model: ModelT,
  preset: TaskPreset
): number | null {
  const intelligence = intelligenceForPreset(model, preset.id);
  const cost = costPerTaskFromPreset(model, preset);
  return computeValueRateScore(intelligence, cost);
}

/**
 * 파레토 최적 판정: 같은 프리셋 내 유효 모델 중
 * cost <= target.cost && intelligence >= target.intelligence 이면서
 * 둘 중 하나가 엄격히 우수한 다른 모델이 없으면 isPareto true
 */
export function markParetoOptimal(
  models: ModelT[],
  preset: TaskPreset,
  costOf: (m: ModelT) => number | null,
  intelligenceOf: (m: ModelT) => number | null
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  const rows = models.map((m) => ({
    id: m.id,
    cost: costOf(m),
    intelligence: intelligenceOf(m),
  }));
  const valid = rows.filter(
    (r): r is { id: string; cost: number; intelligence: number } =>
      r.cost !== null && r.intelligence !== null
  );
  for (const target of rows) {
    if (target.cost === null || target.intelligence === null) {
      result.set(target.id, false);
      continue;
    }
    let dominated = false;
    for (const other of valid) {
      if (other.id === target.id) continue;
      if (
        other.cost <= (target.cost as number) &&
        other.intelligence >= (target.intelligence as number) &&
        (other.cost < (target.cost as number) ||
          other.intelligence > (target.intelligence as number))
      ) {
        dominated = true;
        break;
      }
    }
    result.set(target.id, !dominated);
  }
  return result;
}

