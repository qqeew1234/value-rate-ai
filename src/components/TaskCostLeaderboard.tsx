import React, { useMemo, useState } from 'react';
import type { Model, Plan, TaskPreset } from '../../shared/schema';
import { costPerTaskFromPreset } from '../../shared/pricing';
import { formatUsdRate } from '../lib/format';

interface TaskCostLeaderboardProps {
  models: Model[];
  plans: Plan[];
  presets: TaskPreset[];
}

type TierFilter = 'all' | 'frontier' | 'balanced' | 'economy';

export function TaskCostLeaderboard({ models, plans, presets }: TaskCostLeaderboardProps) {
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? 'coding');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');

  const preset = presets.find((p) => p.id === presetId) ?? presets[0];

  const rows = useMemo(() => {
    const planByModel = new Map<string, Plan[]>();
    for (const plan of plans.filter((p) => p.status === 'active')) {
      for (const mid of plan.includedModelIds) {
        const list = planByModel.get(mid) ?? [];
        if (!list.includes(plan)) list.push(plan);
        planByModel.set(mid, list);
      }
    }
    return models
      .filter((m) => m.status === 'active')
      .filter((m) => preset.modality === null || m.modality === preset.modality)
      .map((m) => {
        const cost = costPerTaskFromPreset(m, preset);
        return { model: m, cost, plans: planByModel.get(m.id) ?? [] };
      })
      .filter((r) => tierFilter === 'all' || r.model.performanceTier === tierFilter);
  }, [models, plans, preset, tierFilter]);

  const sorted = useMemo(() => {
    const priced = rows.filter((r) => r.cost !== null).sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0));
    const unpriced = rows.filter((r) => r.cost === null);
    return [...priced, ...unpriced];
  }, [rows]);

  return (
    <section aria-label="작업 1회당 가성비 모델 리더보드" className="space-y-4">
      <div className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pill-scroller" role="group" aria-label="작업 프리셋 선택">
            {presets.map((p) => {
              const active = presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPresetId(p.id)}
                  className={`flex-none cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#1A1919] text-[#FDFDFC]'
                      : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1] hover:text-[#1A1919]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="성능 티어 필터">
            {(['all', 'frontier', 'balanced', 'economy'] as TierFilter[]).map((t) => {
              const active = tierFilter === t;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTierFilter(t)}
                  className={`flex-none cursor-pointer rounded-full px-3 py-1 text-xs transition-colors ${
                    active
                      ? 'bg-[#1A1919] text-[#FDFDFC]'
                      : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1]'
                  }`}
                >
                  {t === 'all' ? '전체 티어' : t}
                </button>
              );
            })}
          </div>
        </div>
        <p className="tnum text-xs text-[#1A1919]/65">
          프리셋 {preset.label} — 입력 {preset.inputTokens.toLocaleString()}tok · 캐시 입력{' '}
          {preset.cachedInputTokens.toLocaleString()}tok · 출력 {preset.outputTokens.toLocaleString()}tok (1회당)
        </p>
      </div>

      <div tabIndex={0} role="region" aria-labelledby="task-cost-caption" className="ledger-table-region">
        <table className="ledger-table ledger-table-stacked" style={{ '--label-1': '"작업당 비용"', '--label-2': '"1M 단가"', '--label-3': '"티어"', '--label-4': '"플랜"' } as React.CSSProperties}>
          <caption id="task-cost-caption" className="sr-only">
            작업 프리셋 기준 작업 1회당 예상 비용 리더보드
          </caption>
          <thead>
            <tr className="border-b border-[#E4E1DA] text-left">
              <th className="px-4 py-3 ledger-label">순위 · 모델</th>
              <th className="px-4 py-3 ledger-label text-right">작업 1회당 예상 비용</th>
              <th className="px-4 py-3 ledger-label text-right">1M 공식 단가 (입력/캐시/출력)</th>
              <th className="px-4 py-3 ledger-label">성능 티어</th>
              <th className="px-4 py-3 ledger-label">포함 구독 플랜</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E1DA]">
            {sorted.slice(0, 25).map((row, idx) => {
              const m = row.model;
              const p = m.officialPricing;
              return (
                <tr key={m.id} className={idx === 0 && row.cost !== null ? 'ledger-row-highlight' : 'hover:bg-[#F3F1EE]/45'}>
                  <th className="px-4 py-3.5 text-left font-medium text-[#1A1919]">
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full tnum text-[11px] ${idx < 3 ? 'bg-[#E4F222] font-semibold text-[#1A1919] ring-1 ring-[#1A1919]' : 'bg-[#F3F1EE] text-[#1A1919]/70'}`}>
                        {idx + 1}
                      </span>
                      <span>{m.name}</span>
                    </div>
                    <div className="pl-7 tnum text-[11px] font-normal text-[#1A1919]/55">
                      {m.provider} · {m.id}
                    </div>
                  </th>
                  <td data-col="1" className="px-4 py-3.5 text-right tnum text-sm font-semibold text-[#1A1919]">
                    {row.cost === null ? (
                      <span title="공식 단가 미확인">미공개</span>
                    ) : (
                      formatUsdRate(row.cost)
                    )}
                  </td>
                  <td data-col="2" className="px-4 py-3.5 text-right tnum text-xs text-[#1A1919]">
                    {formatUsdRate(p.inputPer1M)} / {formatUsdRate(p.cachedInputPer1M)} / {formatUsdRate(p.outputPer1M)}
                  </td>
                  <td data-col="3" className="px-4 py-3.5 tnum text-xs text-[#1A1919]/80">
                    {m.performanceTier}
                    {m.isReasoning ? <span className="ml-1 rounded-[4px] bg-[#F3F1EE] px-1 py-0.5 text-[10px]">추론</span> : ''}
                  </td>
                  <td data-col="4" className="px-4 py-3.5 text-xs">
                    <div className="flex flex-wrap gap-1">
                      {row.plans.slice(0, 3).map((plan) => (
                        <a
                          key={plan.id}
                          href={`/plans?open=${encodeURIComponent(plan.id)}`}
                          className="rounded-[4px] border border-[#E4E1DA] bg-[#FDFDFC] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/80 hover:border-[#1A1919]"
                        >
                          {plan.vendor}
                        </a>
                      ))}
                      {row.plans.length > 3 && <span className="tnum text-[10px] text-[#1A1919]/50">+{row.plans.length - 3}</span>}
                      {row.plans.length === 0 && <span className="tnum text-[10px] text-[#1A1919]/40">—</span>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sorted.length > 25 && (
        <p className="tnum text-xs text-[#1A1919]/55 px-1">상위 25개 표시 · 전체 {sorted.length}개</p>
      )}
      {sorted.length === 0 && (
        <div className="surface-frame p-10 text-center">
          <p className="text-sm text-[#1A1919]/60">조건과 일치하는 검증 모델이 없습니다.</p>
        </div>
      )}
    </section>
  );
}
