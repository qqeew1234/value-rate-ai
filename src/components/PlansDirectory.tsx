import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { Plan } from '../../shared/schema';
import {
  formatMonthlyUsd,
  formatUtcTimestamp,
  PLAN_CATEGORY_LABELS,
  PRICE_TIER_LABELS,
  STATUS_LABELS,
} from '../lib/format';
import { PlanDetailDrawer } from './PlanDetailDrawer';

type TabFilter =
  | 'all'
  | 'general'
  | 'coding'
  | 'multimodal'
  | 'team';

interface BandFilter {
  free: boolean;
  budget: boolean;
  standard: boolean;
  power: boolean;
  includeCautionRetired: boolean;
}

interface PlansDirectoryProps {
  plans: Plan[];
  kpis: {
    activeCount: number;
    totalCount: number;
    cautionOrRetiredCount: number;
    freeCount: number;
    latestVerifiedAt: string;
  };
}

const PILL_TABS: { id: TabFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'general', label: PLAN_CATEGORY_LABELS.general },
  { id: 'coding', label: PLAN_CATEGORY_LABELS.coding },
  { id: 'multimodal', label: PLAN_CATEGORY_LABELS.multimodal },
  { id: 'team', label: PLAN_CATEGORY_LABELS.team },
];

const priceBand = (p: Plan): 'free' | 'budget' | 'standard' | 'power' | null => {
  const m = p.monthlyPriceUsd;
  if (m === 0) return 'free';
  if (m > 0 && m <= 15) return 'budget';
  if (m > 15 && m <= 40) return 'standard';
  if (m >= 100 && m <= 200) return 'power';
  return null;
};

export function PlansDirectory({ plans, kpis }: PlansDirectoryProps) {
  const [activeTab, setActiveTab] = useState<TabFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [bands, setBands] = useState<BandFilter>({
    free: false,
    budget: false,
    standard: false,
    power: false,
    includeCautionRetired: false,
  });
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const openId = params.get('open');
    const showCaution = params.get('caution') === '1';
    if (showCaution) {
      setBands((prev) => ({ ...prev, includeCautionRetired: true }));
    }
    if (openId) {
      const target = plans.find((p) => p.id === openId);
      if (target) {
        if (target.status !== 'active') {
          setBands((prev) => ({ ...prev, includeCautionRetired: true }));
        }
        setSelectedPlan(target);
      }
    }
  }, [plans]);

  const toggleBand = (key: keyof BandFilter) => {
    setBands((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleCompare = (planId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCompareIds((prev) => {
      if (prev.includes(planId)) return prev.filter((id) => id !== planId);
      if (prev.length >= 4) return prev;
      return [...prev, planId];
    });
  };

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plans.filter((plan) => {
      if (!bands.includeCautionRetired && plan.status !== 'active') {
        return false;
      }
      if (activeTab !== 'all' && plan.category !== activeTab) return false;

      const anyBand =
        bands.free || bands.budget || bands.standard || bands.power;
      if (anyBand) {
        const band = priceBand(plan);
        const inBand =
          (bands.free && band === 'free') ||
          (bands.budget && band === 'budget') ||
          (bands.standard && band === 'standard') ||
          (bands.power && band === 'power');
        if (!inBand) return false;
      }

      if (q) {
        const haystack = [plan.name, plan.vendor, plan.id, ...plan.bestForTasks]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [plans, activeTab, bands, searchQuery]);

  const bandToggleButtons: { key: keyof BandFilter; label: string }[] = [
    { key: 'free', label: '$0 무료' },
    { key: 'budget', label: '$1–$15' },
    { key: 'standard', label: '$16–$40' },
    { key: 'power', label: '$100–$200' },
    {
      key: 'includeCautionRetired',
      label: `종료·주의 포함 (${kpis.cautionOrRetiredCount})`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top KPI Ledger Bar */}
      <section aria-label="구독 플랜 원장 핵심 지표" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="ledger-label">VERIFIED PLAN LEDGER · 1ST-PARTY AUDIT</span>
          <span className="ledger-label">
            FREE PLANS · {kpis.freeCount}
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-[12px] border border-[#E4E1DA] bg-[#FDFDFC] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="ledger-label">활성 플랜 수</span>
              <span className="rounded-[4px] bg-[#F3F1EE] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/70">
                ACTIVE
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="tnum text-2xl font-normal text-[#1A1919]">{kpis.activeCount}</span>
              <span className="text-xs text-[#1A1919]/55">전체 {kpis.totalCount}개 중</span>
            </div>
          </div>

          <div className="rounded-[12px] border border-[#1A1919]/15 bg-[#E4F222] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="tnum text-xs font-medium uppercase tracking-wider text-[#1A1919]">
                무료 플랜
              </span>
              <span className="rounded-[4px] bg-[#1A1919]/10 px-1.5 py-0.5 tnum text-[10px] font-semibold text-[#1A1919]">
                $0 TIER
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="tnum text-2xl font-medium text-[#1A1919]">{kpis.freeCount}</span>
              <span className="text-xs font-medium text-[#1A1919]/75">월 $0 진입 플랜</span>
            </div>
          </div>

          <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="ledger-label">가장 저렴한 유료</span>
              <span className="rounded-[4px] bg-[#FDFDFC] border border-[#E4E1DA] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/70">
                BUDGET
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="tnum text-2xl font-normal text-[#1A1919]">
                {formatMonthlyUsd(
                  Math.min(
                    ...plans
                      .filter((p) => p.status === 'active' && p.monthlyPriceUsd > 0)
                      .map((p) => p.monthlyPriceUsd)
                  )
                )}
              </span>
              <span className="text-xs text-[#1A1919]/55">월 최저 유료 플랜</span>
            </div>
          </div>

          <div className="rounded-[12px] bg-[#1A1919] text-[#FDFDFC] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="tnum text-xs uppercase tracking-wider text-white/65">
                마지막 자동 검증
              </span>
              <span className="rounded-[4px] bg-white/10 px-1.5 py-0.5 tnum text-[10px] text-[#E4F222]">
                DAILY UTC
              </span>
            </div>
            <div className="mt-3">
              <span className="tnum text-xs sm:text-sm text-[#FDFDFC]">
                {formatUtcTimestamp(kpis.latestVerifiedAt)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Filter Controls Frame */}
      <section aria-label="플랜 카테고리 및 가격대 필터" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="카테고리 필터 탭">
            {PILL_TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-none cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                    selected
                      ? 'bg-[#1A1919] text-[#FDFDFC]'
                      : 'bg-[#F3F1EE] text-[#1A1919]/75 hover:bg-[#EAE7E1] hover:text-[#1A1919]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-64 shrink-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#1A1919]/45"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="플랜명, 벤더, 용도 검색..."
              aria-label="구독 플랜 검색"
              className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 pl-8 pr-3 py-1.5 text-xs text-[#1A1919] placeholder:text-[#1A1919]/45 focus:bg-[#FDFDFC]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E1DA]">
          <span className="ledger-label mr-1">가격대:</span>
          {bandToggleButtons.map(({ key, label }) => {
            const active = bands[key];
            const isCautionToggle = key === 'includeCautionRetired';
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleBand(key)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors ${
                  active
                    ? isCautionToggle
                      ? 'border-[#9A3412] bg-[#FEF3EB] text-[#9A3412] font-medium'
                      : 'border-[#1A1919] bg-[#E4F222] text-[#1A1919] font-medium'
                    : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/70 hover:bg-[#F3F1EE]'
                }`}
              >
                {active && <Check className="h-3 w-3" aria-hidden="true" />}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Results Header */}
      <div className="flex items-center justify-between px-1">
        <p className="tnum text-xs text-[#1A1919]/65">
          표시 중: <strong className="text-[#1A1919]">{filteredPlans.length}</strong>개 플랜 · 카드를 클릭하면 요금 원장 드로어가 열립니다.
        </p>
        {!bands.includeCautionRetired && kpis.cautionOrRetiredCount > 0 && (
          <button
            type="button"
            onClick={() => toggleBand('includeCautionRetired')}
            className="cursor-pointer tnum text-xs text-[#9A3412] underline underline-offset-4 hover:text-[#7C2D12]"
          >
            주의·종료 항목 {kpis.cautionOrRetiredCount}개 보기
          </button>
        )}
      </div>

      {/* Card Grid */}
      {filteredPlans.length === 0 ? (
        <div className="surface-frame p-10 text-center space-y-3">
          <p className="text-base text-[#1A1919]">선택한 필터 조건과 일치하는 플랜이 없습니다.</p>
          <button
            type="button"
            onClick={() => {
              setActiveTab('all');
              setSearchQuery('');
              setBands({
                free: false,
                budget: false,
                standard: false,
                power: false,
                includeCautionRetired: true,
              });
            }}
            className="cursor-pointer rounded-[8px] bg-[#1A1919] px-4 py-2 text-xs text-[#FDFDFC]"
          >
            필터 초기화
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPlans.map((plan) => {
            const inCompare = compareIds.includes(plan.id);
            const isCautionOrRetired = plan.status !== 'active';
            const annual =
              plan.annualMonthlyPriceUsd !== null
                ? formatMonthlyUsd(plan.annualMonthlyPriceUsd)
                : null;

            return (
              <article
                key={plan.id}
                className={`ledger-card p-5 flex flex-col justify-between gap-4 ${
                  isCautionOrRetired ? 'border-[#F5D0B5] bg-[#FDFDFC]' : ''
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="ledger-label">
                        {PLAN_CATEGORY_LABELS[plan.category]}
                      </span>
                      <span className="rounded-full bg-[#F3F1EE] border border-[#E4E1DA] px-2 py-0.5 tnum text-[10px] text-[#1A1919]/70">
                        {PRICE_TIER_LABELS[plan.priceTier]}
                      </span>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 tnum text-[11px] ${
                        plan.status === 'active'
                          ? 'bg-[#F3F1EE] text-[#1A1919] border border-[#E4E1DA]'
                          : 'bg-[#FEF3EB] text-[#9A3412] border border-[#F5D0B5] font-medium'
                      }`}
                    >
                      {STATUS_LABELS[plan.status]}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-xl font-normal tracking-[-0.02em] text-[#1A1919]">
                      <button
                        type="button"
                        onClick={() => setSelectedPlan(plan)}
                        className="cursor-pointer text-left hover:underline decoration-[#1A1919]/40 underline-offset-4 inline-flex items-center gap-1.5"
                      >
                        <span>
                          {plan.vendor} {plan.name}
                        </span>
                        <ArrowUpRight className="h-4 w-4 text-[#1A1919]/45" aria-hidden="true" />
                      </button>
                    </h2>
                    <p className="mt-1 text-xs text-[#1A1919]/55">{plan.id}</p>
                  </div>

                  {plan.cautionReason && (
                    <div className="rounded-[8px] border border-[#F5D0B5] bg-[#FEF3EB] px-3 py-2 text-xs text-[#9A3412] flex items-start gap-2">
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{plan.cautionReason}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 rounded-[8px] bg-[#F3F1EE] p-2.5 border border-[#E4E1DA]/80">
                    <div>
                      <div className="tnum text-[10px] uppercase text-[#1A1919]/55">월 요금</div>
                      <div className="tnum text-xs font-medium text-[#1A1919] mt-0.5">
                        {formatMonthlyUsd(plan.monthlyPriceUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="tnum text-[10px] uppercase text-[#1A1919]/55">연간 월 환산</div>
                      <div className="tnum text-xs font-medium text-[#1A1919] mt-0.5">
                        {annual ?? '미공개'}
                      </div>
                    </div>
                    <div>
                      <div className="tnum text-[10px] uppercase text-[#1A1919]/55">한도 유형</div>
                      <div className="tnum text-xs font-medium text-[#1A1919] mt-0.5 truncate" title={plan.quotaType}>
                        {plan.quotaType.replace(/-/g, ' ')}
                      </div>
                    </div>
                  </div>

                  {plan.quotaSummary && (
                    <div className="flex items-start gap-1.5 text-xs text-[#1A1919]/80">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#1A1919]" aria-hidden="true" />
                      <span>{plan.quotaSummary}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#E4E1DA] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {plan.bestForTasks.slice(0, 4).map((task) => (
                      <span
                        key={task}
                        className="rounded-[4px] border border-[#E4E1DA] bg-[#F3F1EE] px-2 py-0.5 tnum text-[11px] text-[#1A1919]/75"
                      >
                        {task}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto">
                    <button
                      type="button"
                      onClick={(e) => toggleCompare(plan.id, e)}
                      aria-pressed={inCompare}
                      title="최대 4개 비교함에 추가"
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-[8px] border px-2.5 py-1.5 text-xs transition-colors ${
                        inCompare
                          ? 'border-[#1A1919] bg-[#1A1919] text-[#E4F222]'
                          : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/75 hover:bg-[#F3F1EE]'
                      }`}
                    >
                      <span>{inCompare ? '비교 선택됨' : '비교'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedPlan(plan)}
                      className="cursor-pointer rounded-[8px] bg-[#1A1919] px-3 py-1.5 text-xs text-[#FDFDFC] hover:bg-[#323030] transition-colors"
                    >
                      요금 원장
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Floating Compare Dock */}
      {compareIds.length > 0 && (
        <div className="sticky bottom-4 z-20 mx-auto max-w-2xl rounded-[12px] bg-[#1A1919] text-[#FDFDFC] px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3 border border-white/10">
          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#E4F222] tnum font-semibold text-[#1A1919]">
              {compareIds.length}
            </span>
            <span>개 플랜 비교 선택됨 (최대 4개)</span>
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
              href={`/compare?type=plans&ids=${encodeURIComponent(compareIds.join(','))}`}
              className="rounded-[8px] bg-[#E4F222] px-3.5 py-1.5 text-xs font-semibold text-[#1A1919] hover:bg-[#D9E815] transition-colors"
            >
              나란히 비교하기 →
            </a>
          </div>
        </div>
      )}

      <PlanDetailDrawer plan={selectedPlan} onClose={() => setSelectedPlan(null)} />
    </div>
  );
}
