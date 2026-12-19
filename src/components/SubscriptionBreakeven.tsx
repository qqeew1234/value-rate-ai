import React, { useMemo, useState } from 'react';
import type { Model, Plan, TaskPreset } from '../../shared/schema';
import {
  breakevenForPlan,
  estimateModelApi,
  type BreakevenInput,
} from '../../shared/calculator';
import { formatUsdRate, formatMonthlyUsd } from '../lib/format';

interface SubscriptionBreakevenProps {
  models: Model[];
  plans: Plan[];
  presets: TaskPreset[];
  compactPreview?: boolean;
}

export function SubscriptionBreakeven({ models, plans, presets, compactPreview = false }: SubscriptionBreakevenProps) {
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? 'coding');
  const [dailyRuns, setDailyRuns] = useState<number>(10);
  const [comparePlanId, setComparePlanId] = useState<string>('');
  const preset = presets.find((p) => p.id === presetId) ?? presets[0];
  const monthlyRuns = dailyRuns * 30;

  const input: BreakevenInput = useMemo(
    () => ({ preset, monthlyRuns }),
    [preset, monthlyRuns]
  );

  const rows = useMemo(() => estimateModelApi(models, input), [models, input]);
  const paidPlans = plans.filter((p) => p.status === 'active' && p.monthlyPriceUsd > 0);
  const defaultPlan =
    paidPlans.find((p) => Math.abs(p.monthlyPriceUsd - 20) < 0.001) ?? paidPlans[0];
  const comparePlan =
    plans.find((p) => p.id === comparePlanId && p.monthlyPriceUsd > 0) ?? defaultPlan;

  const visibleRows = compactPreview ? rows.slice(0, 6) : rows;

  return (
    <div className="space-y-6">
      <section aria-label="손익분기 계산기 입력" className="surface-frame p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-hairline">
          <div>
            <span className="ledger-label">SUBSCRIPTION VS API BREAKEVEN · PAYG INCLUDED</span>
            <p className="text-sm text-carbon/70 mt-0.5">
              작업 프리셋과 하루 작업 횟수를 조절하면 모델별 월간 API 종량제 예상액과 주요 구독 플랜 월정액을 나란히 비교하고 손익분기점을 표시합니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPresetId(p.id)}
                aria-pressed={presetId === p.id}
                className={`vr-pill vr-pill--sm ${
                  presetId === p.id ? 'vr-pill--active' : 'vr-pill--idle'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="breakeven-daily" className="text-xs font-medium text-carbon">
              하루 작업 횟수
            </label>
            <span className="tnum text-xs font-medium text-carbon">
              월 {monthlyRuns.toLocaleString()}회 · 일 {dailyRuns}회
            </span>
          </div>
          <input
            id="breakeven-daily"
            type="range"
            min={1}
            max={200}
            step={1}
            value={dailyRuns}
            onChange={(e) => setDailyRuns(Number(e.target.value))}
            className="ramp-slider"
            aria-label="하루 작업 횟수 슬라이더"
          />
          <div className="flex justify-between tnum text-xs text-carbon/65">
            <span>1회/일</span>
            <span>프리셋: {preset.label}</span>
            <span>200회/일</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="breakeven-plan" className="ledger-label block">
            비교 기준 구독 플랜
          </label>
          <select
            id="breakeven-plan"
            value={comparePlanId || defaultPlan.id}
            onChange={(e) => setComparePlanId(e.target.value)}
            className="w-full rounded-[8px] border border-hairline bg-stone/70 px-3 py-2 text-xs text-carbon"
          >
            {paidPlans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name} · {formatMonthlyUsd(plan.monthlyPriceUsd)}/월
              </option>
            ))}
          </select>
        </div>
      </section>

      <div tabIndex={0} role="region" aria-labelledby="breakeven-caption" className="ledger-table-region">
        <table className="ledger-table ledger-table-stacked" style={{ '--label-1': '"월 API 예상액"', '--label-2': '"손익분기 월 횟수"', '--label-3': '"구독 전환 시 유리"', '--label-4': '""' } as React.CSSProperties}>
          <caption id="breakeven-caption" className="sr-only">
            모델별 월간 API 종량제 예상액과 구독 플랜 손익분기 비교표
          </caption>
          <thead>
            <tr className="border-b border-hairline text-left">
              <th className="px-4 py-3 ledger-label">모델</th>
              <th className="px-4 py-3 ledger-label text-right">작업당 비용</th>
              <th className="px-4 py-3 ledger-label text-right">월간 API 종량제 예상액</th>
              <th className="px-4 py-3 ledger-label">손익분기 월 작업 횟수 (선택 플랜)</th>
              <th className="px-4 py-3 ledger-label">유리한 플랜</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {visibleRows.map((row) => {
              const model = models.find((m) => m.id === row.modelId);
              if (!model) return null;
              const cmp = breakevenForPlan(model, comparePlan, input);
              return (
                <tr key={row.modelId} className="hover:bg-stone/45">
                  <th className="px-4 py-3.5 text-left font-medium text-carbon">
                    <div>{row.modelName}</div>
                    <div className="tnum text-xs font-normal text-carbon/65">{row.provider}</div>
                  </th>
                  <td data-col="0" className="px-4 py-3.5 text-right tnum text-xs text-carbon">
                    {row.costPerTask === null ? '미공개' : formatUsdRate(row.costPerTask)}
                  </td>
                  <td data-col="1" className="px-4 py-3.5 text-right tnum text-sm font-semibold text-carbon">
                    {row.monthlyApiUsd === null ? '미공개' : formatMonthlyUsd(row.monthlyApiUsd)}
                  </td>
                  <td data-col="2" className="px-4 py-3.5 tnum text-xs text-carbon">
                    {cmp.breakevenRunsPerMonth === null
                      ? '미공개'
                      : `${Math.round(cmp.breakevenRunsPerMonth).toLocaleString()}회/월 (${comparePlan.name})`}
                  </td>
                  <td data-col="3" className="px-4 py-3.5 text-xs">
                    {cmp.subscriptionCheaper ? (
                      <a
                        href={`/plans?open=${encodeURIComponent(comparePlan.id)}`}
                        className="rounded-[4px] bg-signal px-2 py-1 tnum text-xs font-medium text-carbon hover:bg-signal-hover"
                      >
                        {comparePlan.name} 월 {formatMonthlyUsd(comparePlan.monthlyPriceUsd)} 전환 유리
                      </a>
                    ) : (
                      <span className="tnum text-xs text-carbon/65">API 종량제 유리</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {compactPreview && rows.length > 6 && (
        <div className="flex justify-end">
          <a href="/calculator" className="inline-flex items-center gap-1.5 rounded-[8px] bg-signal px-4 py-2 text-xs font-semibold text-carbon hover:bg-signal-hover transition-colors">
            <span>전체 {rows.length}개 모델 계산기 열기 →</span>
          </a>
        </div>
      )}

      <section aria-label="주요 구독 플랜 월정액" className="surface-frame p-4 space-y-2">
        <span className="ledger-label block">주요 구독 플랜 월정액 (나란히 비교 기준)</span>
        <div className="flex flex-wrap gap-2">
          {paidPlans.slice(0, 12).map((plan) => (
            <a
              key={plan.id}
              href={`/plans?open=${encodeURIComponent(plan.id)}`}
              className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper px-2.5 py-1 text-xs text-carbon hover:border-carbon"
            >
              <span>{plan.name}</span>
              <span className="tnum font-medium">{formatMonthlyUsd(plan.monthlyPriceUsd)}</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
