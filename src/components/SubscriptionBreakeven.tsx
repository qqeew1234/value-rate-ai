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
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E4E1DA]">
          <div>
            <span className="ledger-label">SUBSCRIPTION VS API BREAKEVEN · PAYG INCLUDED</span>
            <p className="text-sm text-[#1A1919]/70 mt-0.5">
              작업 프리셋과 하루 작업 횟수를 조절하면 모델별 월간 API 종량제 예상액과 주요 구독 플랜 월정액을 나란히 비교하고 손익분기점을 표시합니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPresetId(p.id)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors ${
                  presetId === p.id
                    ? 'border-[#1A1919] bg-[#1A1919] text-[#FDFDFC]'
                    : 'border-[#E4E1DA] bg-[#F3F1EE] text-[#1A1919] hover:border-[#1A1919]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="breakeven-daily" className="text-xs font-medium text-[#1A1919]">
              하루 작업 횟수
            </label>
            <span className="tnum text-xs font-medium text-[#1A1919]">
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
          <div className="flex justify-between tnum text-[11px] text-[#1A1919]/50">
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
            className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 px-3 py-2 text-xs text-[#1A1919]"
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
            <tr className="border-b border-[#E4E1DA] text-left">
              <th className="px-4 py-3 ledger-label">모델</th>
              <th className="px-4 py-3 ledger-label text-right">작업당 비용</th>
              <th className="px-4 py-3 ledger-label text-right">월간 API 종량제 예상액</th>
              <th className="px-4 py-3 ledger-label">손익분기 월 작업 횟수 (선택 플랜)</th>
              <th className="px-4 py-3 ledger-label">유리한 플랜</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E1DA]">
            {visibleRows.map((row) => {
              const model = models.find((m) => m.id === row.modelId);
              if (!model) return null;
              const cmp = breakevenForPlan(model, comparePlan, input);
              return (
                <tr key={row.modelId} className="hover:bg-[#F3F1EE]/45">
                  <th className="px-4 py-3.5 text-left font-medium text-[#1A1919]">
                    <div>{row.modelName}</div>
                    <div className="tnum text-[11px] font-normal text-[#1A1919]/55">{row.provider}</div>
                  </th>
                  <td data-col="0" className="px-4 py-3.5 text-right tnum text-xs text-[#1A1919]">
                    {row.costPerTask === null ? '미공개' : formatUsdRate(row.costPerTask)}
                  </td>
                  <td data-col="1" className="px-4 py-3.5 text-right tnum text-sm font-semibold text-[#1A1919]">
                    {row.monthlyApiUsd === null ? '미공개' : formatMonthlyUsd(row.monthlyApiUsd)}
                  </td>
                  <td data-col="2" className="px-4 py-3.5 tnum text-xs text-[#1A1919]">
                    {cmp.breakevenRunsPerMonth === null
                      ? '미공개'
                      : `${Math.round(cmp.breakevenRunsPerMonth).toLocaleString()}회/월 (${comparePlan.name})`}
                  </td>
                  <td data-col="3" className="px-4 py-3.5 text-xs">
                    {cmp.subscriptionCheaper ? (
                      <a
                        href={`/plans?open=${encodeURIComponent(comparePlan.id)}`}
                        className="rounded-[4px] bg-[#E4F222] px-2 py-1 tnum text-[11px] font-medium text-[#1A1919] hover:bg-[#D9E815]"
                      >
                        {comparePlan.name} 월 {formatMonthlyUsd(comparePlan.monthlyPriceUsd)} 전환 유리
                      </a>
                    ) : (
                      <span className="tnum text-[11px] text-[#1A1919]/50">API 종량제 유리</span>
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
          <a href="/calculator" className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#1A1919] px-4 py-2 text-xs text-[#FDFDFC] hover:bg-[#323030] transition-colors">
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
              className="inline-flex items-center gap-1 rounded-full border border-[#E4E1DA] bg-[#FDFDFC] px-2.5 py-1 text-xs text-[#1A1919] hover:border-[#1A1919]"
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
