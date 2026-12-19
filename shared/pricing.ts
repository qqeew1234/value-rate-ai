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
 * 모델 정렬 헬퍼: 작업당 비용 오름차순 (null=미공개는 후순위)
 */
export function sortByCostPerTask(
  rows: { model: ModelT; costPerTask: number | null }[]
): { model: ModelT; costPerTask: number | null }[] {
  return [...rows].sort((a, b) => {
    if (a.costPerTask === null && b.costPerTask === null) return 0;
    if (a.costPerTask === null) return 1;
    if (b.costPerTask === null) return -1;
    return a.costPerTask - b.costPerTask;
  });
}
