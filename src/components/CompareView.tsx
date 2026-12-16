import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Minus, Scale, Search, X } from 'lucide-react';
import type { Hub, Model } from '../../shared/schema';
import {
  formatContextTokens,
  formatMonthlyUsd,
  formatUsdRate,
  HUB_CATEGORY_LABELS,
  MODEL_MODALITY_LABELS,
  STATUS_LABELS,
} from '../lib/format';

interface CompareViewProps {
  hubs: Hub[];
  models: Model[];
}

type CompareType = 'hubs' | 'models';

function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 4);
}

function BoolCell({ value }: { value: boolean | null }) {
  if (value === null) {
    return <span title="공식 문서 미확인 (데이터 기준 null)" className="tnum text-xs text-[#1A1919]/60">미공개</span>;
  }
  return value ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1A1919]">
      <Check className="h-3.5 w-3.5" aria-hidden="true" /> 지원
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-[#1A1919]/60">
      <Minus className="h-3.5 w-3.5" aria-hidden="true" /> 미지원
    </span>
  );
}

export function CompareView({ hubs, models }: CompareViewProps) {
  const [type, setType] = useState<CompareType>('hubs');
  const [hubIds, setHubIds] = useState<string[]>([]);
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [pickerQuery, setPickerQuery] = useState<string>('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('type');
    const ids = parseIds(params.get('ids'));
    // 존재하지 않는 ID는 걸러낸다 (잘못된 링크가 선택 슬롯을 막지 않게)
    const validHubIds = ids.filter((id) => hubs.some((h) => h.id === id));
    const validModelIds = ids.filter((id) => models.some((m) => m.id === id));
    if (t === 'models') {
      setType('models');
      setModelIds(validModelIds);
    } else {
      setType('hubs');
      const hubIdsParam = parseIds(params.get('hubIds')).filter((id) =>
        hubs.some((h) => h.id === id)
      );
      setHubIds(hubIdsParam.length ? hubIdsParam : validHubIds);
    }
    const modelIdsParam = parseIds(params.get('modelIds')).filter((id) =>
      models.some((m) => m.id === id)
    );
    if (modelIdsParam.length) setModelIds(modelIdsParam);
  }, [hubs, models]);

  const selectedHubs = useMemo(
    () => hubIds.map((id) => hubs.find((h) => h.id === id)).filter(Boolean) as Hub[],
    [hubIds, hubs]
  );
  const selectedModels = useMemo(
    () => modelIds.map((id) => models.find((m) => m.id === id)).filter(Boolean) as Model[],
    [modelIds, models]
  );

  const toggleHub = (id: string) =>
    setHubIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );
  const toggleModel = (id: string) =>
    setModelIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );

  const cheapestHubInput = useMemo(() => {
    const vals = selectedHubs
      .filter((h) => h.pricing.tokenMarkupPercent !== null)
      .map((h) => h.pricing.tokenMarkupPercent as number);
    return vals.length ? Math.min(...vals) : null;
  }, [selectedHubs]);

  const cheapestModelInput = useMemo(() => {
    const vals = selectedModels
      .map((m) => m.officialPricing.inputPer1M)
      .filter((v): v is number => v !== null);
    return vals.length ? Math.min(...vals) : null;
  }, [selectedModels]);

  const hubRows: { label: string; render: (h: Hub) => React.ReactNode }[] = [
    { label: '상태', render: (h) => STATUS_LABELS[h.status] },
    { label: '카테고리', render: (h) => HUB_CATEGORY_LABELS[h.category] },
    {
      label: '구독료 (월)',
      render: (h) =>
        h.pricing.subscriptionMonthlyUsd === null
          ? '미공개'
          : formatMonthlyUsd(h.pricing.subscriptionMonthlyUsd),
    },
    {
      label: '토큰 마크업',
      render: (h) => (
        <span className={h.pricing.tokenMarkupPercent !== null && h.pricing.tokenMarkupPercent === cheapestHubInput ? 'font-semibold' : ''}>
          {h.pricing.tokenMarkupPercent === null ? '미공개' : `${h.pricing.tokenMarkupPercent}%`}
          {h.pricing.tokenMarkupPercent !== null && h.pricing.tokenMarkupPercent === cheapestHubInput && selectedHubs.length > 1 ? ' · 최저' : ''}
        </span>
      ),
    },
    {
      label: '충전 수수료',
      render: (h) =>
        h.pricing.topupFeePercent === null && h.pricing.topupFixedFeeUsd === null
          ? '미공개'
          : `${h.pricing.topupFeePercent ?? 0}%${h.pricing.topupFixedFeeUsd ? ` + $${h.pricing.topupFixedFeeUsd.toFixed(2)}` : ''}`,
    },
    { label: '과금 단위', render: (h) => h.pricing.billingUnit.toUpperCase() },
    { label: '마크업 0%', render: (h) => <BoolCell value={h.attributes.zeroMarkup} /> },
    { label: '카드 불필요 무료/체험', render: (h) => <BoolCell value={h.attributes.noCardFreeTrial} /> },
    { label: '오픈소스 MIT', render: (h) => <BoolCell value={h.attributes.openSourceMit} /> },
    { label: 'OpenAI 호환', render: (h) => <BoolCell value={h.attributes.openaiCompatible} /> },
    { label: 'ZDR 지원', render: (h) => <BoolCell value={h.attributes.zdrSupported} /> },
    { label: '무료 / 체험 한도', render: (h) => h.pricing.freeTierSummary ?? '미공개' },
    { label: '누적·조건 해금 혜택', render: (h) => h.pricing.unlockBenefitSummary ?? '없음' },
    { label: '최신 릴리즈', render: (h) => h.latestReleaseTag ?? '—' },
  ];

  const modelRows: { label: string; render: (m: Model) => React.ReactNode }[] = [
    { label: '제조사', render: (m) => m.provider },
    { label: '모달리티', render: (m) => MODEL_MODALITY_LABELS[m.modality] },
    { label: '상태', render: (m) => STATUS_LABELS[m.status] },
    { label: '컨텍스트', render: (m) => formatContextTokens(m.contextWindow) },
    { label: '최대 출력', render: (m) => (m.maxOutputTokens ? `${Math.round(m.maxOutputTokens / 1024)}K tok` : '미공개') },
    {
      label: '공식 원가 (입력 / 출력 1M)',
      render: (m) => (
        <span className={m.officialPricing.inputPer1M !== null && m.officialPricing.inputPer1M === cheapestModelInput ? 'font-semibold' : ''}>
          {formatUsdRate(m.officialPricing.inputPer1M)} / {formatUsdRate(m.officialPricing.outputPer1M)}
          {m.officialPricing.inputPer1M !== null && m.officialPricing.inputPer1M === cheapestModelInput && selectedModels.length > 1 ? ' · 최저 입력' : ''}
        </span>
      ),
    },
    { label: '캐시 입력 1M', render: (m) => formatUsdRate(m.officialPricing.cachedInputPer1M) },
    {
      label: '구매 가능 허브 수',
      render: (m) => `${m.hubPricing.filter((r) => r.available).length}개 허브`,
    },
    {
      label: '무료 티어 보유 허브',
      render: (m) => `${m.hubPricing.filter((r) => r.available && r.freeTierAvailable).length}개`,
    },
  ];

  const activeIds = type === 'hubs' ? hubIds : modelIds;
  const activeItems = (type === 'hubs' ? selectedHubs : selectedModels) as ({ id: string; name: string })[];
  const allItems = type === 'hubs' ? hubs : models;
  const filteredPickerItems = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter((item) => {
      const provider = 'provider' in item ? item.provider : '';
      return `${item.name} ${item.id} ${provider}`.toLowerCase().includes(q);
    });
  }, [allItems, pickerQuery]);

  return (
    <div className="space-y-6">
      {/* Type Switch + Picker */}
      <section aria-label="비교 대상 선택" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="pill-scroller" role="group" aria-label="비교 유형 선택">
            <button
              type="button"
              aria-pressed={type === 'hubs'}
              onClick={() => {
                setType('hubs');
                setPickerQuery('');
              }}
              className={`flex-none cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium ${
                type === 'hubs' ? 'bg-[#1A1919] text-[#FDFDFC]' : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1]'
              }`}
            >
              허브 · 에이전트 비교
            </button>
            <button
              type="button"
              aria-pressed={type === 'models'}
              onClick={() => {
                setType('models');
                setPickerQuery('');
              }}
              className={`flex-none cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium ${
                type === 'models' ? 'bg-[#1A1919] text-[#FDFDFC]' : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1]'
              }`}
            >
              가성비 모델 비교
            </button>
          </div>
          <span className="tnum text-xs text-[#1A1919]/65">
            선택됨 <strong className="text-[#1A1919]">{activeIds.length}</strong> / 4
          </span>
        </div>

        {/* Selected Chips Summary */}
        {activeItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E4E1DA]">
            <span className="ledger-label mr-1">선택됨:</span>
            {activeItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => (type === 'hubs' ? toggleHub(item.id) : toggleModel(item.id))}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#1A1919] bg-[#1A1919] px-3 py-1 text-xs font-medium text-[#E4F222] hover:bg-[#2E2D2D] transition-colors"
              >
                <span>{item.name.split(' (')[0]}</span>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {/* Search Input for Large Lists (e.g. 335 models) */}
        {allItems.length > 20 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E4E1DA]">
            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#1A1919]/45"
                aria-hidden="true"
              />
              <input
                type="search"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="비교할 모델명·제조사 검색..."
                aria-label="비교할 모델 검색"
                className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 pl-8 pr-3 py-1.5 text-xs text-[#1A1919] focus:bg-[#FDFDFC]"
              />
            </div>
            <span className="tnum text-xs text-[#1A1919]/60">
              표시 중 <strong className="text-[#1A1919]">{filteredPickerItems.length}</strong> / 전체 {allItems.length}
            </span>
          </div>
        )}

        <div
          className={`flex flex-wrap gap-1.5 ${allItems.length > 20 ? 'max-h-52 overflow-y-auto pr-1 pt-2' : 'pt-3 border-t border-[#E4E1DA]'}`}
        >
          {filteredPickerItems.map((item) => {
            const selected = activeIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => (type === 'hubs' ? toggleHub(item.id) : toggleModel(item.id))}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-xs transition-colors ${
                  selected
                    ? 'border-[#1A1919] bg-[#1A1919] text-[#E4F222] hover:bg-[#2E2D2D] font-medium'
                    : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/75 hover:bg-[#F3F1EE]'
                }`}
              >
                {selected ? <Check className="h-3 w-3" aria-hidden="true" /> : <Scale className="h-3 w-3" aria-hidden="true" />}
                <span>{item.name.split(' (')[0]}</span>
              </button>
            );
          })}
          {filteredPickerItems.length === 0 && (
            <p className="py-4 text-xs text-[#1A1919]/60">검색어와 일치하는 항목이 없습니다.</p>
          )}
        </div>
      </section>

      {activeItems.length === 0 ? (
        <div className="surface-frame p-10 text-center space-y-3">
          <Scale className="mx-auto h-6 w-6 text-[#1A1919]/40" aria-hidden="true" />
          <p className="text-base text-[#1A1919]">
            {type === 'hubs' ? '비교할 허브를 위에서 선택하세요 (최대 4개).' : '비교할 모델을 위에서 선택하세요 (최대 4개).'}
          </p>
          <p className="text-sm text-[#1A1919]/60">
            디렉토리 카드의 &lsquo;비교&rsquo; 버튼으로 선택하면 이 페이지로 바로 연결됩니다.
          </p>
          <a
            href={type === 'hubs' ? '/hubs' : '/models'}
            className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#1A1919] px-4 py-2 text-xs text-[#FDFDFC] hover:bg-[#323030]"
          >
            <span>{type === 'hubs' ? '허브 디렉토리로 이동' : '모델 카탈로그로 이동'}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      ) : (
        <div tabIndex={0} role="region" aria-label="나란히 비교표" className="ledger-table-region">
          <table className="ledger-table">
            <thead>
              <tr className="border-b border-[#E4E1DA] text-left">
                <th className="px-4 py-3 ledger-label min-w-[150px]">비교 항목</th>
                {activeItems.map((item) => (
                  <th key={item.id} className="px-4 py-3 min-w-[180px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium normal-case tracking-normal text-[#1A1919]">{item.name}</span>
                      <button
                        type="button"
                        aria-label={`${item.name} 비교에서 제거`}
                        onClick={() => (type === 'hubs' ? toggleHub(item.id) : toggleModel(item.id))}
                        className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] border border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/60 hover:bg-[#F3F1EE]"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E1DA]">
              {(type === 'hubs' ? hubRows : modelRows).map((row) => (
                <tr key={row.label} className="hover:bg-[#F3F1EE]/40">
                  <th className="px-4 py-3 text-left text-xs font-medium text-[#1A1919]/75">{row.label}</th>
                  {(type === 'hubs' ? selectedHubs : selectedModels).map((item) => (
                    <td key={item.id} className="px-4 py-3 tnum text-xs text-[#1A1919]">
                      {row.render(item as never)}
                    </td>
                  ))}
                </tr>
              ))}
              {type === 'hubs' && (
                <tr className="hover:bg-[#F3F1EE]/40">
                  <th className="px-4 py-3 text-left text-xs font-medium text-[#1A1919]/75">상세 · 연동</th>
                  {selectedHubs.map((h) => (
                    <td key={h.id} className="px-4 py-3">
                      <a
                        href={`/hubs?open=${encodeURIComponent(h.id)}`}
                        className="inline-flex items-center gap-1 rounded-[8px] border border-[#E4E1DA] bg-[#FDFDFC] px-2.5 py-1.5 text-xs text-[#1A1919] hover:bg-[#F3F1EE]"
                      >
                        스니펫 · 원장 열기 <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </td>
                  ))}
                </tr>
              )}
              {type === 'models' && (
                <tr className="hover:bg-[#F3F1EE]/40">
                  <th className="px-4 py-3 text-left text-xs font-medium text-[#1A1919]/75">허브별 경유 단가</th>
                  {selectedModels.map((m) => (
                    <td key={m.id} className="px-4 py-3">
                      <div className="space-y-1">
                        {m.hubPricing.map((r) => (
                          <div key={r.hubId} className="flex items-center justify-between gap-2 tnum text-[11px] text-[#1A1919]/80">
                            <span>{r.hubId}</span>
                            <span>{r.available ? `${formatUsdRate(r.inputPer1M)} / ${formatUsdRate(r.outputPer1M)}` : '미지원'}</span>
                          </div>
                        ))}
                      </div>
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <p className="tnum text-[11px] text-[#1A1919]/55 px-1">
        미확인 수치는 추측 없이 &lsquo;미공개&rsquo;로 표기합니다 (데이터 기준 null 처리). 모든 레코드는 1차 공식 출처 URL과 검증 시각을 포함합니다.
      </p>
    </div>
  );
}
