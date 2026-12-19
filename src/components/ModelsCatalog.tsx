import React, { useMemo, useState } from 'react';
import { ArrowUpDown, LayoutGrid, Search, Table2 } from 'lucide-react';
import type { Model, Plan, TaskPreset } from '../../shared/schema';
import {
  formatContextTokens,
  formatUsdRate,
  MODEL_MODALITY_LABELS,
} from '../lib/format';
import { costPerTaskFromPreset } from '../../shared/pricing';

interface ModelsCatalogProps {
  models: Model[];
  plans: Plan[];
  presets: TaskPreset[];
}

type ModalityTab = 'all' | 'text' | 'audio' | 'image' | 'video';
type SortKey = 'cost-asc' | 'input-asc' | 'context-desc' | 'name-asc';

const PAGE_SIZE = 50;

const providerLogos = new Map([
  ['anthropic', 'anthropic'], ['cohere', 'cohere-color'], ['deepseek', 'deepseek-color'],
  ['google deepmind', 'google-color'], ['meta ai', 'meta-color'], ['minimax', 'minimax-color'],
  ['openai', 'openai'], ['qwen', 'qwen-color'], ['x-ai', 'xai'], ['z.ai', 'zai'],
]);

function hasOfficialRate(model: Model): boolean {
  const p = model.officialPricing;
  return p.inputPer1M !== null || p.cachedInputPer1M !== null || p.outputPer1M !== null;
}

function ModelLogo({ model }: { model: Model }) {
  const id = (model.apiModelId ?? '').toLowerCase();
  const family = id.startsWith('anthropic/claude-') ? 'claude-color'
    : id.startsWith('google/gemini-') ? 'gemini-color'
    : id.startsWith('x-ai/grok-') ? 'grok'
    : undefined;
  const logo = family ?? providerLogos.get(model.provider.trim().toLowerCase());
  if (!logo) return null;

  return <img src={`/logos/${logo}.svg`} alt="" width={18} height={18} loading="lazy" className="inline-block shrink-0 mr-2 align-middle" />;
}

export function ModelsCatalog({ models, plans, presets }: ModelsCatalogProps) {
  const [modality, setModality] = useState<ModalityTab>('all');
  const [minContext, setMinContext] = useState<number>(0);
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? 'coding');
  const [sortBy, setSortBy] = useState<SortKey>('cost-asc');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  const preset = presets.find((p) => p.id === presetId) ?? presets[0];

  const planByModel = useMemo(() => {
    const map = new Map<string, Plan[]>();
    for (const plan of plans.filter((p) => p.status === 'active')) {
      for (const mid of plan.includedModelIds) {
        const list = map.get(mid) ?? [];
        if (!list.some((x) => x.id === plan.id)) list.push(plan);
        map.set(mid, list);
      }
    }
    return map;
  }, [plans]);

  const costOf = (m: Model): number | null => costPerTaskFromPreset(m, preset);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models
      .filter((m) => {
        if (m.status === 'retired') return false;
        if (modality !== 'all' && m.modality !== modality) return false;
        if (minContext > 0 && (m.contextWindow ?? 0) < minContext) return false;
        if (q) {
          const text = [m.name, m.provider, m.apiModelId, m.summary, ...m.highlights]
            .join(' ')
            .toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'cost-asc') {
          const ca = costOf(a);
          const cb = costOf(b);
          if (ca === null && cb === null) return 0;
          if (ca === null) return 1;
          if (cb === null) return -1;
          return ca - cb;
        }
        if (sortBy === 'input-asc') {
          return (
            (a.officialPricing.inputPer1M ?? Number.POSITIVE_INFINITY) -
            (b.officialPricing.inputPer1M ?? Number.POSITIVE_INFINITY)
          );
        }
        if (sortBy === 'context-desc') {
          return (b.contextWindow ?? 0) - (a.contextWindow ?? 0);
        }
        return a.name.localeCompare(b.name);
      });
  }, [models, modality, minContext, sortBy, searchQuery, preset]);

  const formatTriple = (inRate: number | null, cacheRate: number | null, outRate: number | null) => {
    if (inRate === null && outRate === null) return '미공개';
    return `${formatUsdRate(inRate)} / ${formatUsdRate(cacheRate)} / ${formatUsdRate(outRate)}`;
  };

  const visibleModels = useMemo(
    () => filteredModels.slice(0, visibleCount),
    [filteredModels, visibleCount]
  );
  const remainingCount = Math.max(0, filteredModels.length - visibleModels.length);

  return (
    <div className="space-y-6">
      <section aria-label="모델 필터 및 정렬" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="모달리티 필터">
            {(
              [
                { id: 'all', label: '전체 모달리티' },
                { id: 'text', label: MODEL_MODALITY_LABELS.text },
                { id: 'audio', label: MODEL_MODALITY_LABELS.audio },
                { id: 'image', label: MODEL_MODALITY_LABELS.image },
                { id: 'video', label: MODEL_MODALITY_LABELS.video },
              ] as const
            ).map((tab) => {
              const active = modality === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setModality(tab.id)}
                  className={`vr-pill ${active ? 'vr-pill--active' : 'vr-pill--idle'}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-carbon/65" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="모델명, 제조사 검색..."
                aria-label="모델 카탈로그 검색"
                className="w-full rounded-[8px] border border-hairline bg-stone/70 pl-8 pr-3 py-1.5 text-xs text-carbon focus:bg-paper"
              />
            </div>
            <div className="inline-flex self-start sm:self-auto rounded-[8px] border border-hairline bg-stone p-0.5 shrink-0">
              <button type="button" aria-pressed={viewMode === 'cards'} onClick={() => setViewMode('cards')} className={`inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs ${viewMode === 'cards' ? 'bg-paper text-carbon shadow-xs font-medium' : 'text-carbon/65'}`}>
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>카드</span>
              </button>
              <button type="button" aria-pressed={viewMode === 'table'} onClick={() => setViewMode('table')} className={`inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs ${viewMode === 'table' ? 'bg-paper text-carbon shadow-xs font-medium' : 'text-carbon/65'}`}>
                <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>원장 표</span>
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-hairline">
          <div className="space-y-1.5">
            <label htmlFor="min-context-select" className="ledger-label block">최소 컨텍스트 길이</label>
            <select id="min-context-select" value={minContext} onChange={(e) => setMinContext(Number(e.target.value))} className="w-full rounded-[8px] border border-hairline bg-stone/70 px-3 py-1.5 tnum text-xs text-carbon">
              <option value={0}>제한 없음 (전체)</option>
              <option value={131072}>128K 토큰 이상</option>
              <option value={262144}>256K 토큰 이상</option>
              <option value={1000000}>1M (100만) 토큰 이상</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="preset-select" className="ledger-label block">작업 프리셋 (작업당 비용 기준)</label>
            <select id="preset-select" value={presetId} onChange={(e) => setPresetId(e.target.value)} className="w-full rounded-[8px] border border-hairline bg-stone/70 px-3 py-1.5 text-xs text-carbon">
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="model-sort-select" className="ledger-label flex items-center gap-1">
              <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
              정렬 기준
            </label>
            <select id="model-sort-select" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)} className="w-full rounded-[8px] border border-hairline bg-stone/70 px-3 py-1.5 text-xs text-carbon">
              <option value="cost-asc">작업당 비용 최저순 (프리셋 기준)</option>
              <option value="input-asc">입력 1M 단가 최저순</option>
              <option value="context-desc">컨텍스트 길이 최대순</option>
              <option value="name-asc">모델명 알파벳순</option>
            </select>
          </div>
        </div>
      </section>

      <div className="flex items-center justify-between px-1">
        <p className="tnum text-xs text-carbon/65">
          검증 모델 <strong className="text-carbon">{filteredModels.length}</strong>종 · 작업당 비용은 프리셋 <strong>{preset.label}</strong> 기준입니다.
        </p>
      </div>

      {viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleModels.map((model) => {
            const cost = costOf(model);
            const plansForModel = planByModel.get(model.id) ?? [];
            return (
              <article key={model.id} className="ledger-card p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="ledger-label">{model.provider}</span>
                      <span className="vr-badge vr-badge--soft">
                        {MODEL_MODALITY_LABELS[model.modality]}
                      </span>
                      {model.status === 'caution' && (
                        <span className="vr-badge vr-badge--caution whitespace-normal">
                          주의 · 미검증{model.cautionReason ? ` — ${model.cautionReason}` : ''}
                        </span>
                      )}
                    </div>
                    <span className="rounded-[4px] bg-carbon px-2 py-0.5 tnum text-xs text-paper">
                      CTX {formatContextTokens(model.contextWindow)}
                    </span>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                      <h2 className="text-xl font-normal tracking-[-0.02em] text-carbon min-w-0"><ModelLogo model={model} />{model.name}</h2>
                      <code className="tnum text-xs text-carbon/65 break-all max-w-full">{model.apiModelId}</code>
                    </div>
                    <p className="mt-1.5 text-sm text-carbon/75 leading-relaxed">{model.summary}</p>
                  </div>

                  <div className="rounded-[12px] border border-hairline bg-stone p-3 space-y-2.5">
                    <div className="flex items-center justify-between pb-2 border-b border-hairline">
                      <div>
                        <span className="tnum text-xs uppercase tracking-wider text-carbon/65 block">
                          제조사 공식 단가 (입력 / 캐시 / 출력 1M)
                        </span>
                        {model.officialPricing.unitNote && (
                          <span className="text-xs text-carbon/65">{model.officialPricing.unitNote}</span>
                        )}
                      </div>
                      {hasOfficialRate(model) ? (
                        <div className="rounded-[8px] bg-carbon px-2.5 py-1 tnum text-sm font-semibold text-paper">
                          {formatTriple(
                            model.officialPricing.inputPer1M,
                            model.officialPricing.cachedInputPer1M,
                            model.officialPricing.outputPer1M
                          )}
                        </div>
                      ) : (
                        <div className="rounded-[8px] border border-hairline bg-paper px-2.5 py-1 text-xs font-medium text-carbon/65">
                          단가 미공개
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-carbon/65">작업당 예상 비용 ({preset.label})</span>
                      <span className="tnum font-semibold text-carbon">
                        {cost === null ? '미공개' : formatUsdRate(cost)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-carbon/65">성능 티어</span>
                      <span className="tnum text-carbon">
                        {model.performanceTier}
                        {model.isReasoning ? ' · 추론' : ''}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="ledger-label block">제공 구독 플랜</span>
                    <div className="flex flex-wrap gap-1.5">
                      {plansForModel.slice(0, 6).map((plan) => (
                        <a
                          key={plan.id}
                          href={`/plans?open=${encodeURIComponent(plan.id)}`}
                          className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper px-2.5 py-1 text-xs text-carbon hover:border-carbon hover:bg-stone transition-colors"
                        >
                          <span>{plan.name}</span>
                        </a>
                      ))}
                      {plansForModel.length === 0 && <span className="text-xs text-carbon/65">—</span>}
                      {plansForModel.length > 6 && <span className="tnum text-xs text-carbon/65">+{plansForModel.length - 6}</span>}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-hairline flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {model.highlights.slice(0, 4).map((tag) => (
                      <span key={tag} className="rounded-[4px] bg-stone border border-hairline px-2 py-0.5 tnum text-xs text-carbon/75">
                        {tag}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 ml-auto">
                    <a
                      href={model.sourceUrls[0]}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-[8px] border border-hairline bg-paper px-2.5 py-1.5 tnum text-xs text-carbon/70 hover:bg-stone"
                    >
                      <span>출처</span>
                    </a>
                    <a href="/calculator" className="inline-flex items-center gap-1 rounded-[8px] bg-signal px-2.5 py-1.5 text-xs font-semibold text-carbon hover:bg-signal-hover">
                      <span>손익분기</span>
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div tabIndex={0} role="region" aria-labelledby="models-ledger-caption" className="ledger-table-region">
          <table className="ledger-table ledger-table-stacked" style={{ '--label-1': '"컨텍스트"', '--label-2': '"공식 단가"', '--label-3': '"작업당 비용"', '--label-4': '"플랜"', '--label-5': '""' } as React.CSSProperties}>
            <caption id="models-ledger-caption" className="sr-only">
              가성비 AI 모델 제조사 공식 단가 및 작업당 비용 비교표
            </caption>
            <thead>
              <tr className="border-b border-hairline text-left">
                <th className="px-4 py-3 ledger-label">모델 / 제조사</th>
                <th className="px-4 py-3 ledger-label">컨텍스트</th>
                <th className="px-4 py-3 ledger-label">제조사 공식 단가 (입/캐시/출)</th>
                <th className="px-4 py-3 ledger-label text-right">작업당 비용</th>
                <th className="px-4 py-3 ledger-label">제공 플랜</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {visibleModels.map((model) => {
                const cost = costOf(model);
                const plansForModel = planByModel.get(model.id) ?? [];
                return (
                  <tr key={model.id} className="hover:bg-stone/40">
                    <th className="px-4 py-3.5 text-left font-medium text-carbon">
                      <div><ModelLogo model={model} />{model.name}</div>
                      <div className="tnum text-xs font-normal text-carbon/65">
                        {model.provider} · {MODEL_MODALITY_LABELS[model.modality]}
                      </div>
                    </th>
                    <td data-col="1" className="px-4 py-3.5 tnum text-xs text-carbon">{formatContextTokens(model.contextWindow)}</td>
                    <td data-col="2" className="px-4 py-3.5 tnum text-xs font-semibold text-carbon">
                      {hasOfficialRate(model) ? (
                        <span className="rounded-[4px] bg-carbon px-2 py-0.5 text-paper">
                          {formatTriple(model.officialPricing.inputPer1M, model.officialPricing.cachedInputPer1M, model.officialPricing.outputPer1M)}
                        </span>
                      ) : (
                        <span className="font-normal text-carbon/65" title="공식 단가 미확인">—</span>
                      )}
                    </td>
                    <td data-col="3" className="px-4 py-3.5 text-right tnum text-xs text-carbon">
                      {cost === null ? '미공개' : formatUsdRate(cost)}
                    </td>
                    <td data-col="4" className="px-4 py-3.5 text-xs">
                      <div className="flex flex-wrap gap-1">
                        {plansForModel.slice(0, 4).map((plan) => (
                          <a key={plan.id} href={`/plans?open=${encodeURIComponent(plan.id)}`} className="rounded-[4px] border border-hairline bg-paper px-1.5 py-0.5 tnum text-xs text-carbon/80 hover:border-carbon">
                            {plan.name}
                          </a>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {remainingCount > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <button type="button" onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)} className="cursor-pointer rounded-[8px] bg-signal px-4 py-2 text-xs font-semibold text-carbon hover:bg-signal-hover transition-colors">
            50개 더 보기 (남은 {remainingCount}종)
          </button>
          <button type="button" onClick={() => setVisibleCount(filteredModels.length)} className="cursor-pointer rounded-[8px] border border-hairline bg-paper px-4 py-2 text-xs text-carbon/80 hover:bg-stone transition-colors">
            전체 {filteredModels.length}종 모두 보기
          </button>
        </div>
      )}
    </div>
  );
}
