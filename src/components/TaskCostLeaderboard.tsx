import React, { useMemo, useState } from 'react';
import type { Model, Plan, TaskPreset } from '../../shared/schema';
import {
  allowedModalitiesForPreset,
  computeValueRateScore,
  costPerTaskFromPreset,
  intelligenceDetailForPreset,
  intelligenceForPreset,
  markParetoOptimal,
} from '../../shared/pricing';
import { formatUsdRate } from '../lib/format';

interface TaskCostLeaderboardProps {
  models: Model[];
  plans: Plan[];
  presets: TaskPreset[];
}

type TierFilter = 'all' | 'frontier' | 'balanced' | 'economy';
type SortMode = 'value' | 'intelligence' | 'cost';

function metricForSort(
  row: { value: number | null; intelligence: number | null; cost: number | null },
  sortMode: SortMode
): number | null {
  if (sortMode === 'value') return row.value;
  if (sortMode === 'intelligence') return row.intelligence;
  return row.cost;
}

export function TaskCostLeaderboard({ models, plans, presets }: TaskCostLeaderboardProps) {
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? 'coding');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('value');
  const [showUndisclosed, setShowUndisclosed] = useState<boolean>(false);

  const preset = presets.find((p) => p.id === presetId) ?? presets[0];

  const rows = useMemo(() => {
    const planByModel = new Map<string, Plan[]>();
    for (const plan of plans.filter((p) => p.status === 'active')) {
      for (const mid of plan.includedModelIds) {
        const list = planByModel.get(mid) ?? [];
        if (!list.some((x) => x.id === plan.id)) list.push(plan);
        planByModel.set(mid, list);
      }
    }
    return models
      .filter((m) => m.status === 'active')
      .filter((m) => tierFilter === 'all' || m.performanceTier === tierFilter)
      .filter((m) => allowedModalitiesForPreset(preset).includes(m.modality))
      .map((m) => {
        const cost = costPerTaskFromPreset(m, preset);
        const detail = intelligenceDetailForPreset(m, preset.id);
        const intelligence = detail?.score ?? null;
        const value = computeValueRateScore(intelligence, cost);
        return {
          model: m,
          cost,
          intelligence,
          usedGeneralFallback: detail?.usedGeneralFallback ?? false,
          value,
          plans: planByModel.get(m.id) ?? [],
        };
      });
  }, [models, plans, preset, tierFilter, presetId]);

  const paretoMap = useMemo(
    () =>
      markParetoOptimal(
        rows.map((r) => r.model),
        preset,
        (m) => costPerTaskFromPreset(m, preset),
        (m) => intelligenceForPreset(m, preset.id)
      ),
    [rows, preset]
  );

  const validRows = rows.filter(
    (r) => r.cost !== null && r.intelligence !== null && r.value !== null
  );
  const forcedShowUndisclosed = validRows.length === 0;
  const effectiveShowUndisclosed = showUndisclosed || forcedShowUndisclosed;
  const scoredCount = rows.filter((r) => metricForSort(r, sortMode) !== null).length;

  const visibleRows = useMemo(() => {
    let filtered = rows;
    if (!effectiveShowUndisclosed) {
      filtered = filtered.filter(
        (r) => r.cost !== null && r.intelligence !== null && r.value !== null
      );
    }
    const sorted = [...filtered].sort((a, b) => {
      const ma = metricForSort(a, sortMode);
      const mb = metricForSort(b, sortMode);
      if (ma !== null && mb !== null && ma !== mb) {
        return sortMode === 'cost' ? ma - mb : mb - ma;
      }
      if ((ma === null) !== (mb === null)) return ma === null ? 1 : -1;
      if (a.cost !== null && b.cost !== null && a.cost !== b.cost) return a.cost - b.cost;
      if (
        a.intelligence !== null &&
        b.intelligence !== null &&
        a.intelligence !== b.intelligence
      ) {
        return b.intelligence - a.intelligence;
      }
      return a.model.name.localeCompare(b.model.name);
    });
    return sorted.slice(0, 25);
  }, [rows, sortMode, effectiveShowUndisclosed]);

  const rankedRows = useMemo(() => {
    let rank = 0;
    return visibleRows.map((row) => {
      const hasMetric = metricForSort(row, sortMode) !== null;
      return { row, rank: hasMetric ? ++rank : null };
    });
  }, [visibleRows, sortMode]);

  const undisclosedCount = rows.filter(
    (r) => r.cost === null || r.intelligence === null || r.value === null
  ).length;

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
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="정렬 방식">
            {(['value', 'intelligence', 'cost'] as SortMode[]).map((mode) => {
              const active = sortMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSortMode(mode)}
                  className={`flex-none cursor-pointer rounded-full px-3 py-1 text-xs transition-colors ${
                    active
                      ? 'bg-[#1A1919] text-[#FDFDFC]'
                      : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1]'
                  }`}
                >
                  {mode === 'value' ? '가성비순' : mode === 'intelligence' ? '지능순' : '최저 비용순'}
                </button>
              );
            })}
          </div>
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
        <p className="tnum text-xs text-[#1A1919]/65">
          프리셋 {preset.label} — 입력 {preset.inputTokens.toLocaleString()}tok · 캐시 입력{' '}
          {preset.cachedInputTokens.toLocaleString()}tok · 출력 {preset.outputTokens.toLocaleString()}tok (1회당)
        </p>
      </div>

      {scoredCount === 0 && (
        <div role="status" className="rounded-[10px] border border-[#E4E1DA] bg-[#F3F1EE] px-4 py-3 text-xs leading-relaxed text-[#1A1919]/75">
          {sortMode === 'value'
            ? '검증된 벤치마크 점수가 없어 가성비 순위를 산정할 수 없습니다. 확인된 작업당 비용만 표시하며, 최저 비용순으로 정렬해 비교할 수 있습니다.'
            : sortMode === 'intelligence'
              ? '검증된 벤치마크 점수가 없어 지능 순위를 산정할 수 없습니다.'
              : '확인된 비용 데이터가 없어 비용 순위를 산정할 수 없습니다.'}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 px-1">
        <button
          type="button"
          disabled={forcedShowUndisclosed}
          title={forcedShowUndisclosed ? '유효한 성능·비용 데이터가 없어 미공개 모델을 자동 표시합니다' : undefined}
          aria-pressed={effectiveShowUndisclosed}
          onClick={() => setShowUndisclosed((v) => !v)}
          className={`rounded-full border px-3 py-1 text-xs transition-colors ${
            forcedShowUndisclosed ? 'cursor-default' : 'cursor-pointer'
          } ${
            effectiveShowUndisclosed
              ? 'border-[#1A1919] bg-[#E4F222] text-[#1A1919] font-medium'
              : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/70 hover:bg-[#F3F1EE]'
          }`}
        >
          미공개 모델 포함 ({undisclosedCount}개)
        </button>
      </div>

      <div tabIndex={0} role="region" aria-labelledby="task-cost-caption" className="ledger-table-region">
        <table className="ledger-table ledger-table-stacked" style={{ '--label-1': '"가성비 지수"', '--label-2': '"지능"', '--label-3': '"1회 비용"', '--label-4': '"1M 단가"', '--label-5': '"플랜"' } as React.CSSProperties}>
          <caption id="task-cost-caption" className="sr-only">
            작업 프리셋 기준 가성비 지수 리더보드
          </caption>
          <thead>
            <tr className="border-b border-[#E4E1DA] text-left">
              <th className="px-4 py-3 ledger-label">순위 · 모델</th>
              <th className="px-4 py-3 ledger-label text-right">가성비 지수</th>
              <th className="px-4 py-3 ledger-label text-right">지능 점수</th>
              <th className="px-4 py-3 ledger-label text-right">작업 1회당 예상 비용</th>
              <th className="px-4 py-3 ledger-label text-right">1M 공식 단가</th>
              <th className="px-4 py-3 ledger-label">포함 구독 플랜</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E1DA]">
            {rankedRows.map(({ row, rank }) => {
              const m = row.model;
              const p = m.officialPricing;
              const isPareto = paretoMap.get(m.id) ?? false;
              return (
                <tr key={m.id} className={rank === 1 ? 'ledger-row-highlight' : 'hover:bg-[#F3F1EE]/45'}>
                  <th className="px-4 py-3.5 text-left font-medium text-[#1A1919]">
                    <div className="flex items-center gap-2">
                      <span
                        title={rank === null ? '평가 지표 미확인으로 순위 미산정' : undefined}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full tnum text-[11px] ${
                          rank === null
                            ? 'text-[#1A1919]/40'
                            : rank <= 3
                              ? 'bg-[#E4F222] font-semibold text-[#1A1919] ring-1 ring-[#1A1919]'
                              : 'bg-[#F3F1EE] text-[#1A1919]/70'
                        }`}
                      >
                        {rank ?? '—'}
                      </span>
                      <span>{m.name}</span>
                    </div>
                    <div className="pl-7 tnum text-[11px] font-normal text-[#1A1919]/55">
                      {m.provider} · {m.id}
                    </div>
                  </th>
                  <td data-col="1" className="px-4 py-3.5 text-right tnum text-sm font-semibold text-[#1A1919]">
                    {row.value === null ? (
                      <span title="지능 또는 단가 미확인">미공개</span>
                    ) : (
                      <>
                        {row.value.toFixed(2)}
                        {isPareto && (
                          <span className="ml-1 rounded-[4px] bg-[#E4F222] px-1 py-0.5 tnum text-[10px] font-semibold text-[#1A1919]" title="파레토 최적">PARETO</span>
                        )}
                      </>
                    )}
                  </td>
                  <td data-col="2" className="px-4 py-3.5 text-right tnum text-xs text-[#1A1919]">
                    {row.intelligence === null ? (
                      '미공개'
                    ) : (
                      <>
                        {row.intelligence.toFixed(1)}
                        {row.usedGeneralFallback && (
                          <span
                            className="ml-1 text-[10px] text-[#1A1919]/55"
                            title="전용 벤치마크 미확보로 종합 점수로 대체"
                          >
                            종합 대체
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td data-col="3" className="px-4 py-3.5 text-right tnum text-xs text-[#1A1919]">
                    {row.cost === null ? '미공개' : formatUsdRate(row.cost)}
                  </td>
                  <td data-col="4" className="px-4 py-3.5 text-right tnum text-xs text-[#1A1919]">
                    {formatUsdRate(p.inputPer1M)} / {formatUsdRate(p.cachedInputPer1M)} / {formatUsdRate(p.outputPer1M)}
                  </td>
                  <td data-col="5" className="px-4 py-3.5 text-xs">
                    <div className="flex flex-wrap gap-1">
                      {row.plans.slice(0, 3).map((plan) => (
                        <a
                          key={plan.id}
                          href={`/plans?open=${encodeURIComponent(plan.id)}`}
                          className="rounded-[4px] border border-[#E4E1DA] bg-[#FDFDFC] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/80 hover:border-[#1A1919]"
                        >
                          {plan.name}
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
      {visibleRows.length === 0 && (
        <div className="surface-frame p-10 text-center">
          <p className="text-sm text-[#1A1919]/60">조건과 일치하는 검증 모델이 없습니다.</p>
        </div>
      )}
    </section>
  );
}
