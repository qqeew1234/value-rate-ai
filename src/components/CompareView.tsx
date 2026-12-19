import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Minus, Scale, Search, X } from 'lucide-react';
import type { Model, Plan } from '../../shared/schema';
import {
  formatContextTokens,
  formatMonthlyUsd,
  formatUsdRate,
  MODEL_MODALITY_LABELS,
  OVERAGE_POLICY_LABELS,
  PLAN_CATEGORY_LABELS,
  PRICE_TIER_LABELS,
  QUOTA_TYPE_LABELS,
  STATUS_LABELS,
} from '../lib/format';

interface CompareViewProps {
  plans: Plan[];
  models: Model[];
}

type CompareType = 'plans' | 'models';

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

export function CompareView({ plans, models }: CompareViewProps) {
  const [type, setType] = useState<CompareType>('plans');
  const [planIds, setPlanIds] = useState<string[]>([]);
  const [modelIds, setModelIds] = useState<string[]>([]);
  const [pickerQuery, setPickerQuery] = useState<string>('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get('type');
    const ids = parseIds(params.get('ids'));
    const validPlanIds = ids.filter((id) => plans.some((p) => p.id === id));
    const validModelIds = ids.filter((id) => models.some((m) => m.id === id));
    if (t === 'models') {
      setType('models');
      setModelIds(validModelIds);
    } else {
      setType('plans');
      setPlanIds(validPlanIds.length ? validPlanIds : planIds);
    }
    const modelIdsParam = parseIds(params.get('modelIds')).filter((id) =>
      models.some((m) => m.id === id)
    );
    if (modelIdsParam.length) setModelIds(modelIdsParam);
  }, [plans, models]);

  const selectedPlans = useMemo(
    () => planIds.map((id) => plans.find((p) => p.id === id)).filter(Boolean) as Plan[],
    [planIds, plans]
  );
  const selectedModels = useMemo(
    () => modelIds.map((id) => models.find((m) => m.id === id)).filter(Boolean) as Model[],
    [modelIds, models]
  );

  const togglePlan = (id: string) =>
    setPlanIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );
  const toggleModel = (id: string) =>
    setModelIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );

  const cheapestPlanMonthly = useMemo(() => {
    const vals = selectedPlans.map((p) => p.monthlyPriceUsd);
    return vals.length ? Math.min(...vals) : null;
  }, [selectedPlans]);

  const cheapestModelInput = useMemo(() => {
    const vals = selectedModels
      .map((m) => m.officialPricing.inputPer1M)
      .filter((v): v is number => v !== null);
    return vals.length ? Math.min(...vals) : null;
  }, [selectedModels]);

  const planRows: { label: string; render: (p: Plan) => React.ReactNode }[] = [
    { label: '상태', render: (p) => STATUS_LABELS[p.status] },
    { label: '벤더', render: (p) => p.vendor },
    { label: '카테고리', render: (p) => PLAN_CATEGORY_LABELS[p.category] },
    { label: '가격대 티어', render: (p) => PRICE_TIER_LABELS[p.priceTier] },
    {
      label: '월 요금',
      render: (p) => (
        <span className={p.monthlyPriceUsd === cheapestPlanMonthly && selectedPlans.length > 1 ? 'font-semibold' : ''}>
          {formatMonthlyUsd(p.monthlyPriceUsd)}
          {p.monthlyPriceUsd === cheapestPlanMonthly && selectedPlans.length > 1 ? ' · 최저' : ''}
        </span>
      ),
    },
    {
      label: '연간 월 환산액',
      render: (p) => (p.annualMonthlyPriceUsd === null ? '미공개' : formatMonthlyUsd(p.annualMonthlyPriceUsd)),
    },
    { label: '한도 유형', render: (p) => QUOTA_TYPE_LABELS[p.quotaType] },
    { label: '공식 한도 요약', render: (p) => p.quotaSummary ?? '미공개' },
    { label: '초과 과금 정책', render: (p) => OVERAGE_POLICY_LABELS[p.overagePolicy] },
    {
      label: '포함 모델 수',
      render: (p) => `${p.includedModelIds.length}개`,
    },
    { label: '적합 작업', render: (p) => p.bestForTasks.join(' · ') },
    { label: '공식 출처 수', render: (p) => `${p.sourceUrls.length}개` },
  ];

  const modelRows: { label: string; render: (m: Model) => React.ReactNode }[] = [
    { label: '제조사', render: (m) => m.provider },
    { label: '모달리티', render: (m) => MODEL_MODALITY_LABELS[m.modality] },
    { label: '상태', render: (m) => STATUS_LABELS[m.status] },
    { label: '컨텍스트', render: (m) => formatContextTokens(m.contextWindow) },
    { label: '최대 출력', render: (m) => (m.maxOutputTokens ? `${Math.round(m.maxOutputTokens / 1024)}K tok` : '미공개') },
    {
      label: '공식 원가 (입력 / 캐시 / 출력 1M)',
      render: (m) => (
        <span className={m.officialPricing.inputPer1M !== null && m.officialPricing.inputPer1M === cheapestModelInput ? 'font-semibold' : ''}>
          {formatUsdRate(m.officialPricing.inputPer1M)} / {formatUsdRate(m.officialPricing.cachedInputPer1M)} / {formatUsdRate(m.officialPricing.outputPer1M)}
          {m.officialPricing.inputPer1M !== null && m.officialPricing.inputPer1M === cheapestModelInput && selectedModels.length > 1 ? ' · 최저 입력' : ''}
        </span>
      ),
    },
    { label: '성능 티어', render: (m) => m.performanceTier },
    { label: '추론 모델', render: (m) => <BoolCell value={m.isReasoning} /> },
  ];

  const activeIds = type === 'plans' ? planIds : modelIds;
  const activeItems = (type === 'plans' ? selectedPlans : selectedModels) as { id: string; name: string }[];
  const allItems = type === 'plans' ? plans : models;
  const filteredPickerItems = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter((item) => {
      const vendor = 'vendor' in item ? item.vendor : '';
      return `${item.name} ${item.id} ${vendor}`.toLowerCase().includes(q);
    });
  }, [allItems, pickerQuery]);

  return (
    <div className="space-y-6">
      <section aria-label="비교 대상 선택" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="pill-scroller" role="group" aria-label="비교 유형 선택">
            <button
              type="button"
              aria-pressed={type === 'plans'}
              onClick={() => {
                setType('plans');
                setPickerQuery('');
              }}
              className={`flex-none cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium ${
                type === 'plans' ? 'bg-[#1A1919] text-[#FDFDFC]' : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1]'
              }`}
            >
              구독 플랜 비교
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
              AI 모델 비교
            </button>
          </div>
          <span className="tnum text-xs text-[#1A1919]/65">
            선택됨 <strong className="text-[#1A1919]">{activeIds.length}</strong> / 4
          </span>
        </div>

        {activeItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E4E1DA]">
            <span className="ledger-label mr-1">선택됨:</span>
            {activeItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => (type === 'plans' ? togglePlan(item.id) : toggleModel(item.id))}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#1A1919] bg-[#1A1919] px-3 py-1 text-xs font-medium text-[#E4F222] hover:bg-[#2E2D2D] transition-colors"
              >
                <span>{item.name.split(' (')[0]}</span>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {allItems.length > 20 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E4E1DA]">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#1A1919]/45" aria-hidden="true" />
              <input
                type="search"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="비교할 플랜·모델명 검색..."
                aria-label="비교할 항목 검색"
                className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 pl-8 pr-3 py-1.5 text-xs text-[#1A1919] focus:bg-[#FDFDFC]"
              />
            </div>
            <span className="tnum text-xs text-[#1A1919]/60">
              표시 중 <strong className="text-[#1A1919]">{filteredPickerItems.length}</strong> / 전체 {allItems.length}
            </span>
          </div>
        )}

        <div className={`flex flex-wrap gap-1.5 ${allItems.length > 20 ? 'max-h-52 overflow-y-auto pr-1 pt-2' : 'pt-3 border-t border-[#E4E1DA]'}`}>
          {filteredPickerItems.map((item) => {
            const selected = activeIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => (type === 'plans' ? togglePlan(item.id) : toggleModel(item.id))}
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
          {filteredPickerItems.length === 0 && <p className="py-4 text-xs text-[#1A1919]/60">검색어와 일치하는 항목이 없습니다.</p>}
        </div>
      </section>

      {activeItems.length === 0 ? (
        <div className="surface-frame p-10 text-center space-y-3">
          <Scale className="mx-auto h-6 w-6 text-[#1A1919]/40" aria-hidden="true" />
          <p className="text-base text-[#1A1919]">
            {type === 'plans' ? '비교할 구독 플랜을 위에서 선택하세요 (최대 4개).' : '비교할 모델을 위에서 선택하세요 (최대 4개).'}
          </p>
          <p className="text-sm text-[#1A1919]/60">
            디렉토리 카드의 &lsquo;비교&rsquo; 버튼으로 선택하면 이 페이지로 바로 연결됩니다.
          </p>
          <a href={type === 'plans' ? '/plans' : '/models'} className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#1A1919] px-4 py-2 text-xs text-[#FDFDFC] hover:bg-[#323030]">
            <span>{type === 'plans' ? '플랜 원장으로 이동' : '모델 카탈로그로 이동'}</span>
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
                        onClick={() => (type === 'plans' ? togglePlan(item.id) : toggleModel(item.id))}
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
              {(type === 'plans' ? planRows : modelRows).map((row) => (
                <tr key={row.label} className="hover:bg-[#F3F1EE]/40">
                  <th className="px-4 py-3 text-left text-xs font-medium text-[#1A1919]/75">{row.label}</th>
                  {(type === 'plans' ? selectedPlans : selectedModels).map((item) => (
                    <td key={item.id} className="px-4 py-3 tnum text-xs text-[#1A1919]">
                      {row.render(item as never)}
                    </td>
                  ))}
                </tr>
              ))}
              {type === 'plans' && (
                <tr className="hover:bg-[#F3F1EE]/40">
                  <th className="px-4 py-3 text-left text-xs font-medium text-[#1A1919]/75">요금 원장 열기</th>
                  {selectedPlans.map((p) => (
                    <td key={p.id} className="px-4 py-3">
                      <a href={`/plans?open=${encodeURIComponent(p.id)}`} className="inline-flex items-center gap-1 rounded-[8px] border border-[#E4E1DA] bg-[#FDFDFC] px-2.5 py-1.5 text-xs text-[#1A1919] hover:bg-[#F3F1EE]">
                        원장 · 출처 <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </td>
                  ))}
                </tr>
              )}
              {type === 'models' && (
                <tr className="hover:bg-[#F3F1EE]/40">
                  <th className="px-4 py-3 text-left text-xs font-medium text-[#1A1919]/75">제공 구독 플랜</th>
                  {selectedModels.map((m) => {
                    const holder = plans.filter((p) => p.includedModelIds.includes(m.id));
                    return (
                      <td key={m.id} className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {holder.slice(0, 4).map((p) => (
                            <a key={p.id} href={`/plans?open=${encodeURIComponent(p.id)}`} className="rounded-[4px] border border-[#E4E1DA] bg-[#F3F1EE] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/80 hover:border-[#1A1919]">
                              {p.vendor}
                            </a>
                          ))}
                        </div>
                      </td>
                    );
                  })}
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
