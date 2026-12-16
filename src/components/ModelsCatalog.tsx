import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Calculator,
  ExternalLink,
  LayoutGrid,
  Scale,
  Search,
  Table2,
} from 'lucide-react';
import type { Hub, Model, ModelModality } from '../../shared/schema';
import {
  formatContextTokens,
  formatUsdRate,
  formatUtcTimestamp,
  MODEL_MODALITY_LABELS,
} from '../lib/format';

interface ModelsCatalogProps {
  models: Model[];
  hubs: Hub[];
}

type ModalityTab = 'all' | ModelModality;
type SortKey = 'input-asc' | 'output-asc' | 'context-desc' | 'name-asc';

const FEATURED_HUB_COLUMNS = [
  { id: 'orcarouter', shortName: 'OrcaRouter' },
  { id: 'openrouter', shortName: 'OpenRouter' },
  { id: 'opencode', shortName: 'OpenCode' },
] as const;

const PAGE_SIZE = 50;

export function ModelsCatalog({ models, hubs }: ModelsCatalogProps) {
  const [modality, setModality] = useState<ModalityTab>('all');
  const [minContext, setMinContext] = useState<number>(0);
  const [maxInputPrice, setMaxInputPrice] = useState<number>(1.5);
  const [freeTierOnly, setFreeTierOnly] = useState<boolean>(false);
  // 가격 미확정(null 공식가) 모델을 가격 상한 필터에서 포함할지 (신규 모델이 통째로 사라지는 문제 방지)
  const [includeUnknownPrice, setIncludeUnknownPrice] = useState<boolean>(true);
  const [sortBy, setSortBy] = useState<SortKey>('input-asc');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [modality, minContext, maxInputPrice, freeTierOnly, includeUnknownPrice, sortBy, searchQuery]);

  const hubNameMap = useMemo(
    () => new Map<string, Hub>(hubs.map((h) => [h.id, h])),
    [hubs]
  );

  const toggleCompare = (modelId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(modelId)) return prev.filter((id) => id !== modelId);
      if (prev.length >= 4) return prev;
      return [...prev, modelId];
    });
  };

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models
      .filter((m) => {
        if (m.status === 'retired') return false;
        if (modality !== 'all' && m.modality !== modality) return false;
        if (minContext > 0 && (m.contextWindow ?? 0) < minContext) return false;
        if (maxInputPrice < 1.5) {
          const officialInput = m.officialPricing.inputPer1M;
          if (officialInput === null) {
            // 가격이 아직 확정되지 않은(신규 편입 등) 모델은 토글에 따라 포함/제외
            if (!includeUnknownPrice) return false;
          } else if (officialInput > maxInputPrice) {
            return false;
          }
        }
        if (
          freeTierOnly &&
          !m.hubPricing.some((r) => r.available && r.freeTierAvailable)
        ) {
          return false;
        }
        if (q) {
          const text = [
            m.name,
            m.provider,
            m.apiModelId,
            m.summary,
            ...m.highlights,
          ]
            .join(' ')
            .toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'input-asc') {
          return (
            (a.officialPricing.inputPer1M ?? Number.POSITIVE_INFINITY) -
            (b.officialPricing.inputPer1M ?? Number.POSITIVE_INFINITY)
          );
        }
        if (sortBy === 'output-asc') {
          return (
            (a.officialPricing.outputPer1M ?? Number.POSITIVE_INFINITY) -
            (b.officialPricing.outputPer1M ?? Number.POSITIVE_INFINITY)
          );
        }
        if (sortBy === 'context-desc') {
          return (b.contextWindow ?? 0) - (a.contextWindow ?? 0);
        }
        return a.name.localeCompare(b.name);
      });
  }, [models, modality, minContext, maxInputPrice, freeTierOnly, includeUnknownPrice, sortBy, searchQuery]);

  const formatPair = (inRate: number | null, outRate: number | null) => {
    if (inRate === null && outRate === null) return '미지원';
    return `${formatUsdRate(inRate)} / ${formatUsdRate(outRate)}`;
  };

  const visibleModels = useMemo(
    () => filteredModels.slice(0, visibleCount),
    [filteredModels, visibleCount]
  );
  const remainingCount = Math.max(0, filteredModels.length - visibleModels.length);

  return (
    <div className="space-y-6">
      {/* Filter & Sort Controls Frame */}
      <section aria-label="가성비 모델 필터 및 정렬" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Modality Pill Tabs */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="모달리티 필터">
            {(
              [
                { id: 'all', label: '전체 모달리티' },
                { id: 'text-coding', label: MODEL_MODALITY_LABELS['text-coding'] },
                { id: 'audio-stt-tts', label: MODEL_MODALITY_LABELS['audio-stt-tts'] },
                { id: 'image-video', label: MODEL_MODALITY_LABELS['image-video'] },
              ] as const
            ).map((tab) => {
              const active = modality === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setModality(tab.id)}
                  className={`flex-none cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#1A1919] text-[#FDFDFC]'
                      : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            {/* Search Input */}
            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#1A1919]/45"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="모델명, 제조사 검색..."
                aria-label="모델 카탈로그 검색"
                className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 pl-8 pr-3 py-1.5 text-xs text-[#1A1919] focus:bg-[#FDFDFC]"
              />
            </div>

            {/* View Toggle */}
            <div className="inline-flex self-start sm:self-auto rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE] p-0.5 shrink-0">
              <button
                type="button"
                aria-pressed={viewMode === 'cards'}
                onClick={() => setViewMode('cards')}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs ${
                  viewMode === 'cards'
                    ? 'bg-[#FDFDFC] text-[#1A1919] shadow-xs font-medium'
                    : 'text-[#1A1919]/65'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>카드</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'table'}
                onClick={() => setViewMode('table')}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs ${
                  viewMode === 'table'
                    ? 'bg-[#FDFDFC] text-[#1A1919] shadow-xs font-medium'
                    : 'text-[#1A1919]/65'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>원장 표</span>
              </button>
            </div>
          </div>
        </div>

        {/* Context Length, Max Price Slider & Sort Controls */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-[#E4E1DA]">
          <div className="space-y-1.5">
            <label htmlFor="min-context-select" className="ledger-label block">
              최소 컨텍스트 길이
            </label>
            <select
              id="min-context-select"
              value={minContext}
              onChange={(e) => setMinContext(Number(e.target.value))}
              className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 px-3 py-1.5 tnum text-xs text-[#1A1919]"
            >
              <option value={0}>제한 없음 (전체)</option>
              <option value={131072}>128K 토큰 이상</option>
              <option value={262144}>256K 토큰 이상</option>
              <option value={1000000}>1M (100만) 토큰 이상</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="max-input-slider" className="ledger-label">
                입력 1M 단가 상한
              </label>
              <span className="tnum text-xs font-medium text-[#1A1919]">
                {maxInputPrice >= 1.5 ? '전체 ($1.50+)' : `≤ $${maxInputPrice.toFixed(2)} / 1M`}
              </span>
            </div>
            <input
              id="max-input-slider"
              type="range"
              min={0.1}
              max={1.5}
              step={0.05}
              value={maxInputPrice}
              onChange={(e) => setMaxInputPrice(Number(e.target.value))}
              className="ramp-slider mt-1"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="model-sort-select" className="ledger-label flex items-center gap-1">
              <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
              정렬 기준
            </label>
            <select
              id="model-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 px-3 py-1.5 text-xs text-[#1A1919]"
            >
              <option value="input-asc">입력 1M 단가 최저순</option>
              <option value="output-asc">출력 1M 단가 최저순</option>
              <option value="context-desc">컨텍스트 길이 최대순</option>
              <option value="name-asc">모델명 알파벳순</option>
            </select>
          </div>
        </div>

        {/* Attribute Filter Toggles */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E4E1DA]">
          <span className="ledger-label mr-1">옵션 필터:</span>
          <button
            type="button"
            aria-pressed={freeTierOnly}
            onClick={() => setFreeTierOnly((v) => !v)}
            className={`cursor-pointer rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors ${
              freeTierOnly
                ? 'border-[#1A1919] bg-[#E4F222] text-[#1A1919] font-medium'
                : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/75 hover:bg-[#F3F1EE]'
            }`}
          >
            무료 티어 허브 보유
          </button>

          <button
            type="button"
            aria-pressed={includeUnknownPrice}
            onClick={() => setIncludeUnknownPrice((v) => !v)}
            title="공식가가 아직 확정되지 않은(null) 신규 모델을 가격 상한 필터에 포함합니다"
            className={`cursor-pointer rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors ${
              includeUnknownPrice
                ? 'border-[#1A1919] bg-[#E4F222] text-[#1A1919] font-medium'
                : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/75 hover:bg-[#F3F1EE]'
            }`}
          >
            가격 미확정 포함
          </button>
        </div>
      </section>

      <div className="flex items-center justify-between px-1">
        <p className="tnum text-xs text-[#1A1919]/65">
          검증 모델 <strong className="text-[#1A1919]">{filteredModels.length}</strong>종 · 모든 단가는 1M(백만) 토큰 USD(입력 / 출력) 기준입니다.
          {maxInputPrice < 1.5 && includeUnknownPrice && (
            <span className="text-[#9A3412]"> · 가격 미확정 모델 포함됨 — 상한 미적용</span>
          )}
          {maxInputPrice < 1.5 && !includeUnknownPrice && (
            <span className="text-[#9A3412]"> · 가격 미확정 모델 제외됨</span>
          )}
        </p>
      </div>

      {/* Card Grid View */}
      {viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleModels.map((model) => {
            const inCompare = compareIds.includes(model.id);
            const availableRoutes = model.hubPricing.filter((r) => r.available);

            return (
              <article
                key={model.id}
                className="hub-card p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3.5">
                  {/* Top Metadata Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="ledger-label">{model.provider}</span>
                      <span className="rounded-full bg-[#F3F1EE] border border-[#E4E1DA] px-2.5 py-0.5 text-[11px] whitespace-nowrap text-[#1A1919]/80">
                        {MODEL_MODALITY_LABELS[model.modality]}
                      </span>
                      {model.status === 'caution' && (
                        <span className="rounded-full bg-[#FEF3EB] border border-[#F5D0B5] px-2.5 py-0.5 text-[11px] font-medium text-[#9A3412]">
                          주의 · 미검증{model.cautionReason ? ` — ${model.cautionReason}` : ''}
                        </span>
                      )}
                    </div>
                    <span className="rounded-[4px] bg-[#1A1919] px-2 py-0.5 tnum text-[11px] text-[#FDFDFC]">
                      CTX {formatContextTokens(model.contextWindow)}
                    </span>
                  </div>

                  {/* Title & Summary */}
                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                      <h2 className="text-xl font-normal tracking-[-0.02em] text-[#1A1919] min-w-0">
                        {model.name}
                      </h2>
                      <code className="tnum text-[11px] text-[#1A1919]/50 break-all max-w-full">
                        {model.apiModelId}
                      </code>
                    </div>
                    <p className="mt-1.5 text-sm text-[#1A1919]/75 leading-relaxed">
                      {model.summary}
                    </p>
                  </div>

                  {/* Official Lab Cost vs Major Hubs (OrcaRouter · OpenRouter · OpenCode) */}
                  <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3 space-y-2.5">
                    <div className="flex items-center justify-between pb-2 border-b border-[#E4E1DA]">
                      <div>
                        <span className="tnum text-[10px] uppercase tracking-wider text-[#1A1919]/60 block">
                          제조사 공식 원가 (IN / OUT 1M)
                        </span>
                        {model.officialPricing.unitNote && (
                          <span className="text-[11px] text-[#1A1919]/55">
                            {model.officialPricing.unitNote}
                          </span>
                        )}
                      </div>
                      <div className="rounded-[8px] bg-[#E4F222] px-2.5 py-1 tnum text-sm font-semibold text-[#1A1919]">
                        {formatPair(
                          model.officialPricing.inputPer1M,
                          model.officialPricing.outputPer1M
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {FEATURED_HUB_COLUMNS.map((col) => {
                        const route = model.hubPricing.find((r) => r.hubId === col.id);
                        const isAvail = route?.available && route.inputPer1M !== null;
                        return (
                          <div
                            key={col.id}
                            className="rounded-[8px] bg-[#FDFDFC] border border-[#E4E1DA] p-2"
                          >
                            <div className="tnum text-[10px] text-[#1A1919]/60 truncate">
                              {col.shortName}
                            </div>
                            <div className="mt-0.5 tnum text-xs font-medium text-[#1A1919]">
                              {isAvail && route
                                ? formatPair(route.inputPer1M, route.outputPer1M)
                                : '미지원'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Purchasable Hub Badges (Deep-linked to /hubs?open=<hubId>) */}
                  <div className="space-y-1.5">
                    <span className="ledger-label block">구매 · 호출 가능 허브 연결</span>
                    <div className="flex flex-wrap gap-1.5">
                      {availableRoutes.map((route) => {
                        const hub = hubNameMap.get(route.hubId);
                        return (
                          <a
                            key={route.hubId}
                            href={`/hubs?open=${encodeURIComponent(route.hubId)}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#E4E1DA] bg-[#FDFDFC] px-2.5 py-1 text-xs text-[#1A1919] hover:border-[#1A1919] hover:bg-[#F3F1EE] transition-colors"
                          >
                            <span>{hub?.name.split(' (')[0] ?? route.hubId}</span>
                            {route.freeTierAvailable && (
                              <span className="rounded-full bg-[#E4F222] px-1.5 py-0.2 tnum text-[10px] font-semibold text-[#1A1919]">
                                FREE
                              </span>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Bottom Highlights & Actions */}
                <div className="pt-3 border-t border-[#E4E1DA] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {model.highlights.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-[4px] bg-[#F3F1EE] border border-[#E4E1DA] px-2 py-0.5 tnum text-[11px] text-[#1A1919]/75"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto">
                    <a
                      href={model.sourceUrls[0]}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`1차 공식 출처 검증: ${formatUtcTimestamp(model.lastVerifiedAt)}`}
                      className="inline-flex items-center gap-1 rounded-[8px] border border-[#E4E1DA] bg-[#FDFDFC] px-2.5 py-1.5 tnum text-xs text-[#1A1919]/70 hover:bg-[#F3F1EE]"
                    >
                      <span>출처</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>

                    <button
                      type="button"
                      onClick={() => toggleCompare(model.id)}
                      aria-pressed={inCompare}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-[8px] border px-2.5 py-1.5 text-xs transition-colors ${
                        inCompare
                          ? 'border-[#1A1919] bg-[#1A1919] text-[#E4F222]'
                          : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/75 hover:bg-[#F3F1EE]'
                      }`}
                    >
                      <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{inCompare ? '선택됨' : '비교'}</span>
                    </button>

                    <a
                      href={`/calculator?modality=${encodeURIComponent(model.modality)}`}
                      className="inline-flex items-center gap-1 rounded-[8px] bg-[#1A1919] px-2.5 py-1.5 text-xs text-[#FDFDFC] hover:bg-[#323030]"
                    >
                      <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>월 비용</span>
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Responsive Ledger Table View (modern-web-guidance: responsive-table) */
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="models-ledger-caption"
          className="ledger-table-region"
        >
          <table
            className="ledger-table ledger-table-stacked"
            style={
              {
                '--label-1': '"컨텍스트"',
                '--label-2': '"공식 원가"',
                '--label-3': '"OrcaRouter"',
                '--label-4': '"OpenRouter"',
                '--label-5': '"OpenCode"',
              } as React.CSSProperties
            }
          >
            <caption id="models-ledger-caption" className="sr-only">
              가성비 AI 모델 제조사 공식 원가 및 허브별 경유 단가 비교표
            </caption>
            <thead>
              <tr className="border-b border-[#E4E1DA] text-left">
                <th className="px-4 py-3 ledger-label">모델 / 제조사</th>
                <th className="px-4 py-3 ledger-label">컨텍스트</th>
                <th className="px-4 py-3 ledger-label">제조사 공식 원가</th>
                <th className="px-4 py-3 ledger-label">OrcaRouter</th>
                <th className="px-4 py-3 ledger-label">OpenRouter</th>
                <th className="px-4 py-3 ledger-label">OpenCode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E1DA]">
              {visibleModels.map((model) => {
                const orca = model.hubPricing.find((r) => r.hubId === 'orcarouter');
                const openr = model.hubPricing.find((r) => r.hubId === 'openrouter');
                const openc = model.hubPricing.find((r) => r.hubId === 'opencode');
                return (
                  <tr key={model.id} className="hover:bg-[#F3F1EE]/40">
                    <th className="px-4 py-3.5 text-left font-medium text-[#1A1919]">
                      <div>{model.name}</div>
                      <div className="tnum text-[11px] font-normal text-[#1A1919]/55">
                        {model.provider} · {MODEL_MODALITY_LABELS[model.modality]}
                      </div>
                    </th>
                    <td data-col="1" className="px-4 py-3.5 tnum text-xs text-[#1A1919]">
                      {formatContextTokens(model.contextWindow)}
                    </td>
                    <td data-col="2" className="px-4 py-3.5 tnum text-xs font-semibold text-[#1A1919]">
                      <span className="rounded-[4px] bg-[#E4F222] px-2 py-0.5">
                        {formatPair(
                          model.officialPricing.inputPer1M,
                          model.officialPricing.outputPer1M
                        )}
                      </span>
                    </td>
                    <td data-col="3" className="px-4 py-3.5 tnum text-xs text-[#1A1919]">
                      {orca?.available ? formatPair(orca.inputPer1M, orca.outputPer1M) : '미지원'}
                    </td>
                    <td data-col="4" className="px-4 py-3.5 tnum text-xs text-[#1A1919]">
                      {openr?.available ? formatPair(openr.inputPer1M, openr.outputPer1M) : '미지원'}
                    </td>
                    <td data-col="5" className="px-4 py-3.5 tnum text-xs text-[#1A1919]">
                      {openc?.available ? formatPair(openc.inputPer1M, openc.outputPer1M) : '미지원'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Progressive 50-row Load More */}
      {remainingCount > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
            className="cursor-pointer rounded-[8px] bg-[#1A1919] px-4 py-2 text-xs font-medium text-[#FDFDFC] hover:bg-[#323030] transition-colors"
          >
            50개 더 보기 (남은 {remainingCount}종)
          </button>
          <button
            type="button"
            onClick={() => setVisibleCount(filteredModels.length)}
            className="cursor-pointer rounded-[8px] border border-[#E4E1DA] bg-[#FDFDFC] px-4 py-2 text-xs text-[#1A1919]/80 hover:bg-[#F3F1EE] transition-colors"
          >
            전체 {filteredModels.length}종 모두 보기
          </button>
        </div>
      )}

      {/* Floating Compare Dock */}
      {compareIds.length > 0 && (
        <div className="sticky bottom-4 z-20 mx-auto max-w-2xl rounded-[12px] bg-[#1A1919] text-[#FDFDFC] px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3 border border-white/10">
          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#E4F222] tnum font-semibold text-[#1A1919]">
              {compareIds.length}
            </span>
            <span>개 모델 비교 선택됨 (최대 4개)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCompareIds([])}
              className="cursor-pointer rounded-[8px] px-2.5 py-1 text-xs text-white/70 hover:text-white"
            >
              선택 해제
            </button>
            <a
              href={`/compare?type=models&ids=${encodeURIComponent(compareIds.join(','))}`}
              className="rounded-[8px] bg-[#E4F222] px-3.5 py-1.5 text-xs font-semibold text-[#1A1919] hover:bg-[#D9E815] transition-colors"
            >
              모델 나란히 비교하기 →
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
