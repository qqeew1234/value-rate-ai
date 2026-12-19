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

const SORT_LABELS: Record<SortMode, string> = {
  value: '가성비순',
  intelligence: '지능순',
  cost: '최저 비용순',
};

function metricForSort(
  row: { value: number | null; intelligence: number | null; cost: number | null },
  sortMode: SortMode
): number | null {
  if (sortMode === 'value') return row.value;
  if (sortMode === 'intelligence') return row.intelligence;
  return row.cost;
}

function rateOrDash(value: number | null): string {
  return value === null ? '—' : formatUsdRate(value);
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

  const hasIntelligence = rows.some((r) => r.intelligence !== null);
  const hasValue = rows.some((r) => r.value !== null);
  const hasBenchmark = hasIntelligence && hasValue;

  // When verified benchmarks are missing, fall back to cost-per-task ranking
  // and hide the unavailable value / intelligence controls and columns.
  const availableSortModes: SortMode[] = useMemo(() => {
    const modes: SortMode[] = [];
    if (hasValue) modes.push('value');
    if (hasIntelligence) modes.push('intelligence');
    modes.push('cost');
    return modes;
  }, [hasValue, hasIntelligence]);
  const activeSort: SortMode = availableSortModes.includes(sortMode) ? sortMode : 'cost';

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

  const isComplete = (r: (typeof rows)[number]): boolean =>
    hasBenchmark
      ? r.cost !== null && r.intelligence !== null && r.value !== null
      : r.cost !== null;

  const completeCount = rows.filter(isComplete).length;
  const forcedShowUndisclosed = completeCount === 0;
  const effectiveShowUndisclosed = showUndisclosed || forcedShowUndisclosed;
  const scoredCount = rows.filter((r) => metricForSort(r, activeSort) !== null).length;

  const visibleRows = useMemo(() => {
    let filtered = rows;
    if (!effectiveShowUndisclosed) {
      filtered = filtered.filter((r) =>
        hasBenchmark
          ? r.cost !== null && r.intelligence !== null && r.value !== null
          : r.cost !== null
      );
    }
    const sorted = [...filtered].sort((a, b) => {
      const ma = metricForSort(a, activeSort);
      const mb = metricForSort(b, activeSort);
      if (ma !== null && mb !== null && ma !== mb) {
        return activeSort === 'cost' ? ma - mb : mb - ma;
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
  }, [rows, activeSort, effectiveShowUndisclosed, hasBenchmark]);

  const rankedRows = useMemo(() => {
    let rank = 0;
    return visibleRows.map((row) => {
      const hasMetric = metricForSort(row, activeSort) !== null;
      return { row, rank: hasMetric ? ++rank : null };
    });
  }, [visibleRows, activeSort]);

  const undisclosedCount = rows.filter((r) => !isComplete(r)).length;
  const toggleLabel = hasBenchmark
    ? `미공개 모델 포함 (${undisclosedCount}개)`
    : `비용 미공개 모델 포함 (${undisclosedCount}개)`;

  const tableLabels = hasBenchmark
    ? {
        '--label-1': '"가성비 지수"',
        '--label-2': '"지능"',
        '--label-3': '"1회 비용"',
        '--label-4': '"1M 단가"',
        '--label-5': '"플랜"',
      }
    : {
        '--label-1': '"1회 비용"',
        '--label-2': '"1M 단가"',
        '--label-3': '"플랜"',
      };

  const valueCol = hasBenchmark ? 1 : null;
  const intelligenceCol = hasBenchmark ? 2 : null;
  const costCol = hasBenchmark ? 3 : 1;
  const rateCol = hasBenchmark ? 4 : 2;
  const plansCol = hasBenchmark ? 5 : 3;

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
                  className={`vr-pill ${active ? 'vr-pill--active' : 'vr-pill--idle'}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="정렬 방식">
            {availableSortModes.map((mode) => {
              const active = activeSort === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSortMode(mode)}
                  className={`vr-pill vr-pill--sm ${active ? 'vr-pill--active' : 'vr-pill--idle'}`}
                >
                  {SORT_LABELS[mode]}
                </button>
              );
            })}
            {!hasBenchmark && (
              <span className="tnum text-xs text-carbon/65">벤치마크 미확보 · 비용 기준</span>
            )}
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
                className={`vr-pill vr-pill--sm ${active ? 'vr-pill--active' : 'vr-pill--idle'}`}
              >
                {t === 'all' ? '전체 티어' : t}
              </button>
            );
          })}
        </div>
        <p className="tnum text-xs text-carbon/65">
          프리셋 {preset.label} — 입력 {preset.inputTokens.toLocaleString()}tok · 캐시 입력{' '}
          {preset.cachedInputTokens.toLocaleString()}tok · 출력 {preset.outputTokens.toLocaleString()}tok (1회당)
        </p>
      </div>

      {scoredCount === 0 ? (
        <div role="status" className="rounded-[10px] border border-hairline bg-stone px-4 py-3 text-xs leading-relaxed text-carbon/75">
          {hasBenchmark
            ? activeSort === 'value'
              ? '검증된 벤치마크 점수가 없어 가성비 순위를 산정할 수 없습니다. 최저 비용순으로 정렬해 비교할 수 있습니다.'
              : activeSort === 'intelligence'
                ? '검증된 벤치마크 점수가 없어 지능 순위를 산정할 수 없습니다.'
                : '확인된 비용 데이터가 없어 비용 순위를 산정할 수 없습니다.'
            : '확인된 작업당 비용 데이터가 없어 비용 순위를 산정할 수 없습니다.'}
        </div>
      ) : (
        !hasBenchmark && (
          <div role="status" className="rounded-[10px] border border-hairline bg-stone px-4 py-3 text-xs leading-relaxed text-carbon/75">
            아직 검증된 벤치마크 점수가 없어 가성비 지수 대신 확인된 <strong className="font-medium text-carbon">작업 1회당 비용 최저순</strong>으로 표시합니다. 비용이 확인된 {completeCount}개 모델만 노출되며, 나머지는 아래 토글로 확인할 수 있습니다.
          </div>
        )
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <button
          type="button"
          disabled={forcedShowUndisclosed}
          title={forcedShowUndisclosed ? '유효한 성능·비용 데이터가 없어 미공개 모델을 자동 표시합니다' : undefined}
          aria-pressed={effectiveShowUndisclosed}
          onClick={() => setShowUndisclosed((v) => !v)}
          className={`vr-pill vr-pill--sm ${effectiveShowUndisclosed ? 'vr-pill--signal' : 'vr-pill--outline'}`}
        >
          {toggleLabel}
        </button>
        {hasBenchmark && (
          <span className="text-xs text-carbon/65">
            {showUndisclosedModeNote(activeSort)}
          </span>
        )}
      </div>

      <div tabIndex={0} role="region" aria-labelledby="task-cost-caption" className="ledger-table-region">
        <table className="ledger-table ledger-table-stacked" style={tableLabels as React.CSSProperties}>
          <caption id="task-cost-caption" className="sr-only">
            작업 프리셋 기준 {hasBenchmark ? '가성비 지수' : '작업당 비용'} 리더보드
          </caption>
          <thead>
            <tr className="border-b border-hairline text-left">
              <th className="px-4 py-3 ledger-label">순위 · 모델</th>
              {hasBenchmark && <th className="px-4 py-3 ledger-label text-right">가성비 지수</th>}
              {hasBenchmark && <th className="px-4 py-3 ledger-label text-right">지능 점수</th>}
              <th className="px-4 py-3 ledger-label text-right">작업 1회당 예상 비용</th>
              <th className="px-4 py-3 ledger-label text-right">1M 공식 단가</th>
              <th className="px-4 py-3 ledger-label">포함 구독 플랜</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rankedRows.map(({ row, rank }) => {
              const m = row.model;
              const p = m.officialPricing;
              const isPareto = hasBenchmark && (paretoMap.get(m.id) ?? false);
              const hasOfficialRate = p.inputPer1M !== null || p.cachedInputPer1M !== null || p.outputPer1M !== null;
              return (
                <tr key={m.id} className={rank === 1 ? 'ledger-row-highlight' : 'hover:bg-stone/45'}>
                  <th className="px-4 py-3.5 text-left font-medium text-carbon">
                    <div className="flex items-center gap-2">
                      <span
                        title={rank === null ? '평가 지표 미확인으로 순위 미산정' : undefined}
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full tnum text-xs ${
                          rank === null
                            ? 'text-carbon/65'
                            : rank <= 3
                              ? 'bg-signal font-semibold text-carbon ring-1 ring-carbon'
                              : 'bg-stone text-carbon/70'
                        }`}
                      >
                        {rank ?? '—'}
                      </span>
                      <span>{m.name}</span>
                    </div>
                    <div className="pl-7 tnum text-xs font-normal text-carbon/65">
                      {m.provider} · {m.id}
                    </div>
                  </th>
                  {hasBenchmark && valueCol !== null && (
                    <td data-col={valueCol} className="px-4 py-3.5 text-right tnum text-sm font-semibold text-carbon">
                      {row.value === null ? (
                        <span title="지능 또는 단가 미확인">—</span>
                      ) : (
                        <>
                          {row.value.toFixed(2)}
                          {isPareto && (
                            <span className="ml-1 rounded-[4px] bg-signal px-1 py-0.5 tnum text-xs font-semibold text-carbon" title="파레토 최적">PARETO</span>
                          )}
                        </>
                      )}
                    </td>
                  )}
                  {hasBenchmark && intelligenceCol !== null && (
                    <td data-col={intelligenceCol} className="px-4 py-3.5 text-right tnum text-xs text-carbon">
                      {row.intelligence === null ? (
                        <span title="벤치마크 점수 미확인">—</span>
                      ) : (
                        <>
                          {row.intelligence.toFixed(1)}
                          {row.usedGeneralFallback && (
                            <span
                              className="ml-1 text-xs text-carbon/65"
                              title="전용 벤치마크 미확보로 종합 점수로 대체"
                            >
                              종합 대체
                            </span>
                          )}
                        </>
                      )}
                    </td>
                  )}
                  <td
                    data-col={costCol}
                    className={`px-4 py-3.5 text-right tnum text-carbon ${
                      hasBenchmark ? 'text-xs' : 'text-sm font-semibold'
                    }`}
                  >
                    {row.cost === null ? <span title="공식 단가 미확인">—</span> : formatUsdRate(row.cost)}
                  </td>
                  <td data-col={rateCol} className="px-4 py-3.5 text-right tnum text-xs text-carbon">
                    {hasOfficialRate ? (
                      `${rateOrDash(p.inputPer1M)} / ${rateOrDash(p.cachedInputPer1M)} / ${rateOrDash(p.outputPer1M)}`
                    ) : (
                      <span title="공식 단가 미확인">—</span>
                    )}
                  </td>
                  <td data-col={plansCol} className="px-4 py-3.5 text-xs">
                    <div className="flex flex-wrap gap-1">
                      {row.plans.slice(0, 3).map((plan) => (
                        <a
                          key={plan.id}
                          href={`/plans?open=${encodeURIComponent(plan.id)}`}
                          className="rounded-[4px] border border-hairline bg-paper px-1.5 py-0.5 tnum text-xs text-carbon/80 hover:border-carbon"
                        >
                          {plan.name}
                        </a>
                      ))}
                      {row.plans.length > 3 && <span className="tnum text-xs text-carbon/65">+{row.plans.length - 3}</span>}
                      {row.plans.length === 0 && <span className="tnum text-xs text-carbon/65">—</span>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {undisclosedCount > 0 && (
        <p className="tnum text-xs text-carbon/65 px-1">
          — 표시는 1차 공식 문서에서 확인되지 않은 값(미공개)입니다.
        </p>
      )}
      {visibleRows.length === 0 && (
        <div className="surface-frame p-10 text-center">
          <p className="text-sm text-carbon/65">조건과 일치하는 검증 모델이 없습니다.</p>
        </div>
      )}
    </section>
  );
}

function showUndisclosedModeNote(activeSort: SortMode): string {
  if (activeSort === 'cost') return '작업 1회당 비용이 낮은 순으로 정렬합니다';
  if (activeSort === 'intelligence') return '검증된 지능 점수가 높은 순으로 정렬합니다';
  return '지능 점수와 작업당 비용을 함께 반영한 가성비 지수순입니다';
}
