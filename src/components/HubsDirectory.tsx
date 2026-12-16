import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  GitBranch,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { Hub } from '../../shared/schema';
import {
  formatMonthlyUsd,
  formatUtcTimestamp,
  HUB_CATEGORY_LABELS,
  STATUS_LABELS,
} from '../lib/format';
import { HubDetailDrawer } from './HubDetailDrawer';

type TabFilter =
  | 'all'
  | 'router-gateway'
  | 'agent-harness'
  | 'low-cost-inference'
  | 'unlock-tier';

interface AttributeFilters {
  zeroMarkup: boolean;
  noCardFreeTrial: boolean;
  openSourceMit: boolean;
  openaiCompatible: boolean;
  zdrSupported: boolean;
  includeCautionRetired: boolean;
}

interface HubsDirectoryProps {
  hubs: Hub[];
  kpis: {
    activeCount: number;
    totalCount: number;
    cautionOrRetiredCount: number;
    zeroMarkupCount: number;
    unlockCount: number;
    latestVerifiedAt: string;
  };
}

const PILL_TABS: { id: TabFilter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'router-gateway', label: '라우터 & 게이트웨이' },
  { id: 'agent-harness', label: '에이전트 & 하네스' },
  { id: 'low-cost-inference', label: '저비용 추론 API' },
  { id: 'unlock-tier', label: '누적·조건 해금' },
];

export function HubsDirectory({ hubs, kpis }: HubsDirectoryProps) {
  const [activeTab, setActiveTab] = useState<TabFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [attrs, setAttrs] = useState<AttributeFilters>({
    zeroMarkup: false,
    noCardFreeTrial: false,
    openSourceMit: false,
    openaiCompatible: false,
    zdrSupported: false,
    includeCautionRetired: false,
  });
  const [selectedHub, setSelectedHub] = useState<Hub | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  // Open drawer automatically if ?open=<hubId> is passed from /models or /briefings
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const openId = params.get('open');
    const showCaution = params.get('caution') === '1';
    if (showCaution) {
      setAttrs((prev) => ({ ...prev, includeCautionRetired: true }));
    }
    if (openId) {
      const target = hubs.find((h) => h.id === openId);
      if (target) {
        if (target.status !== 'active') {
          setAttrs((prev) => ({ ...prev, includeCautionRetired: true }));
        }
        setSelectedHub(target);
      }
    }
  }, [hubs]);

  const toggleAttr = (key: keyof AttributeFilters) => {
    setAttrs((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleCompare = (hubId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCompareIds((prev) => {
      if (prev.includes(hubId)) return prev.filter((id) => id !== hubId);
      if (prev.length >= 4) return prev;
      return [...prev, hubId];
    });
  };

  const filteredHubs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return hubs.filter((hub) => {
      if (!attrs.includeCautionRetired && hub.status !== 'active') {
        return false;
      }

      if (activeTab === 'unlock-tier') {
        if (!hub.hasUnlockBenefit) return false;
      } else if (activeTab !== 'all') {
        if (hub.category !== activeTab) return false;
      }

      if (attrs.zeroMarkup && !hub.attributes.zeroMarkup) return false;
      if (attrs.noCardFreeTrial && !hub.attributes.noCardFreeTrial) return false;
      if (attrs.openSourceMit && !hub.attributes.openSourceMit) return false;
      if (attrs.openaiCompatible && !hub.attributes.openaiCompatible) return false;
      if (attrs.zdrSupported && hub.attributes.zdrSupported !== true) return false;

      if (q) {
        const haystack = [
          hub.name,
          hub.tagline,
          hub.description,
          ...hub.tags,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [hubs, activeTab, attrs, searchQuery]);

  const attrToggleButtons: { key: keyof AttributeFilters; label: string }[] = [
    { key: 'zeroMarkup', label: '마크업 0%' },
    { key: 'noCardFreeTrial', label: '카드 불필요 무료/체험' },
    { key: 'openSourceMit', label: '오픈소스 MIT' },
    { key: 'openaiCompatible', label: 'OpenAI 호환' },
    { key: 'zdrSupported', label: 'ZDR 지원' },
    {
      key: 'includeCautionRetired',
      label: `종료·주의 포함 (${kpis.cautionOrRetiredCount})`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top KPI Ledger Bar */}
      <section aria-label="허브 디렉토리 핵심 지표" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="ledger-label">VERIFIED HUB LEDGER · 1ST-PARTY AUDIT</span>
          <span className="ledger-label">
            ZERO-MARKUP RATIO · {Math.round((kpis.zeroMarkupCount / Math.max(1, kpis.activeCount)) * 100)}%
          </span>
        </div>

        {/* Ramp Color Ratio Bar */}
        <div className="h-2.5 w-full overflow-hidden rounded-full border border-[#E4E1DA] flex" aria-hidden="true">
          <div className="bg-[#FDFDFC] basis-[48%]" />
          <div className="bg-[#F3F1EE] basis-[24%]" />
          <div className="bg-[#1A1919] basis-[20%]" />
          <div className="bg-[#E4F222] basis-[8%]" />
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-[12px] border border-[#E4E1DA] bg-[#FDFDFC] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="ledger-label">활성 허브 수</span>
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
                마크업 0% 허브
              </span>
              <span className="rounded-[4px] bg-[#1A1919]/10 px-1.5 py-0.5 tnum text-[10px] font-semibold text-[#1A1919]">
                0% FEE
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="tnum text-2xl font-medium text-[#1A1919]">{kpis.zeroMarkupCount}</span>
              <span className="text-xs font-medium text-[#1A1919]/75">원가 패스스루</span>
            </div>
          </div>

          <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="ledger-label">누적·조건 해금</span>
              <span className="rounded-[4px] bg-[#FDFDFC] border border-[#E4E1DA] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/70">
                UNLOCK
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="tnum text-2xl font-normal text-[#1A1919]">{kpis.unlockCount}</span>
              <span className="text-xs text-[#1A1919]/55">$5~$10 소액 해금</span>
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
      <section aria-label="허브 카테고리 및 속성 필터" className="surface-frame p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Category Filter Pill Tabs (wrap cleanly on mobile, single-row scroller on sm+) */}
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

          {/* Keyword Search */}
          <div className="relative w-full md:w-64 shrink-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#1A1919]/45"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="허브명, BYOK, RPD, ZDR 검색..."
              aria-label="허브 및 에이전트 검색"
              className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/70 pl-8 pr-3 py-1.5 text-xs text-[#1A1919] placeholder:text-[#1A1919]/45 focus:bg-[#FDFDFC]"
            />
          </div>
        </div>

        {/* Attribute Toggles */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E4E1DA]">
          <span className="ledger-label mr-1">속성 토글:</span>
          {attrToggleButtons.map(({ key, label }) => {
            const active = attrs[key];
            const isCautionToggle = key === 'includeCautionRetired';
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleAttr(key)}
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
          표시 중: <strong className="text-[#1A1919]">{filteredHubs.length}</strong>개 허브 · 카드를 클릭하면 요금 원장 및 연동 스니펫 드로어가 열립니다.
        </p>
        {!attrs.includeCautionRetired && kpis.cautionOrRetiredCount > 0 && (
          <button
            type="button"
            onClick={() => toggleAttr('includeCautionRetired')}
            className="cursor-pointer tnum text-xs text-[#9A3412] underline underline-offset-4 hover:text-[#7C2D12]"
          >
            주의·종료 항목 {kpis.cautionOrRetiredCount}개 보기
          </button>
        )}
      </div>

      {/* 2-Column Rounded Paper Card Grid */}
      {filteredHubs.length === 0 ? (
        <div className="surface-frame p-10 text-center space-y-3">
          <p className="text-base text-[#1A1919]">선택한 필터 조건과 일치하는 허브가 없습니다.</p>
          <button
            type="button"
            onClick={() => {
              setActiveTab('all');
              setSearchQuery('');
              setAttrs({
                zeroMarkup: false,
                noCardFreeTrial: false,
                openSourceMit: false,
                openaiCompatible: false,
                zdrSupported: false,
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
          {filteredHubs.map((hub) => {
            const inCompare = compareIds.includes(hub.id);
            const isCautionOrRetired = hub.status !== 'active';

            return (
              <article
                key={hub.id}
                className={`hub-card p-5 flex flex-col justify-between gap-4 ${
                  isCautionOrRetired ? 'border-[#F5D0B5] bg-[#FDFDFC]' : ''
                }`}
              >
                <div className="space-y-3">
                  {/* Card Top Meta Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="ledger-label">
                        {HUB_CATEGORY_LABELS[hub.category]}
                      </span>
                      {hub.latestReleaseTag && (
                        <span className="inline-flex items-center gap-1 rounded-[4px] bg-[#F3F1EE] px-1.5 py-0.5 tnum text-[10px] text-[#1A1919]/70">
                          <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                          {hub.latestReleaseTag}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {hub.attributes.zeroMarkup && hub.status === 'active' && (
                        <span className="rounded-full bg-[#E4F222] px-2.5 py-0.5 tnum text-[11px] font-semibold text-[#1A1919]">
                          0% MARKUP
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-0.5 tnum text-[11px] ${
                          hub.status === 'active'
                            ? 'bg-[#F3F1EE] text-[#1A1919] border border-[#E4E1DA]'
                            : 'bg-[#FEF3EB] text-[#9A3412] border border-[#F5D0B5] font-medium'
                        }`}
                      >
                        {STATUS_LABELS[hub.status]}
                      </span>
                    </div>
                  </div>

                  {/* Title & Tagline */}
                  <div>
                    <h2 className="text-xl font-normal tracking-[-0.02em] text-[#1A1919]">
                      <button
                        type="button"
                        onClick={() => setSelectedHub(hub)}
                        className="cursor-pointer text-left hover:underline decoration-[#1A1919]/40 underline-offset-4 inline-flex items-center gap-1.5"
                      >
                        <span>{hub.name}</span>
                        <ArrowUpRight className="h-4 w-4 text-[#1A1919]/45" aria-hidden="true" />
                      </button>
                    </h2>
                    <p className="mt-1 text-sm text-[#1A1919]/70 leading-relaxed">
                      {hub.tagline}
                    </p>
                  </div>

                  {hub.cautionReason && (
                    <div className="rounded-[8px] border border-[#F5D0B5] bg-[#FEF3EB] px-3 py-2 text-xs text-[#9A3412] flex items-start gap-2">
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{hub.cautionReason}</span>
                    </div>
                  )}

                  {/* Compact Fee Strip */}
                  <div className="grid grid-cols-3 gap-2 rounded-[8px] bg-[#F3F1EE] p-2.5 border border-[#E4E1DA]/80">
                    <div>
                      <div className="tnum text-[10px] uppercase text-[#1A1919]/55">구독료</div>
                      <div className="tnum text-xs font-medium text-[#1A1919] mt-0.5">
                        {hub.pricing.subscriptionMonthlyUsd === null
                          ? <span title="공식 문서 미확인 (데이터 기준 null)">미공개</span>
                          : formatMonthlyUsd(hub.pricing.subscriptionMonthlyUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="tnum text-[10px] uppercase text-[#1A1919]/55">토큰 마크업</div>
                      <div className="tnum text-xs font-medium text-[#1A1919] mt-0.5">
                        {hub.pricing.tokenMarkupPercent === null
                          ? <span title="공식 문서 미확인 (데이터 기준 null)">미공개</span>
                          : `${hub.pricing.tokenMarkupPercent}%`}
                      </div>
                    </div>
                    <div>
                      <div className="tnum text-[10px] uppercase text-[#1A1919]/55">충전 수수료</div>
                      <div className="tnum text-xs font-medium text-[#1A1919] mt-0.5">
                        {hub.pricing.topupFeePercent === null
                          ? <span title="공식 문서 미확인 (데이터 기준 null)">미공개</span>
                          : hub.pricing.topupFeePercent === 0
                            ? '0%'
                            : `${hub.pricing.topupFeePercent}%${
                                hub.pricing.topupFixedFeeUsd
                                  ? `+$${hub.pricing.topupFixedFeeUsd.toFixed(2)}`
                                  : ''
                              }`}
                      </div>
                    </div>
                  </div>

                  {hub.pricing.unlockBenefitSummary && (
                    <div className="flex items-start gap-1.5 text-xs text-[#1A1919]/80">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#1A1919]" aria-hidden="true" />
                      <span>{hub.pricing.unlockBenefitSummary}</span>
                    </div>
                  )}
                </div>

                {/* Bottom Tag Chips (4px radius) & Drawer/Compare Actions */}
                <div className="pt-3 border-t border-[#E4E1DA] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {hub.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-[4px] border border-[#E4E1DA] bg-[#F3F1EE] px-2 py-0.5 tnum text-[11px] text-[#1A1919]/75"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto">
                    <button
                      type="button"
                      onClick={(e) => toggleCompare(hub.id, e)}
                      aria-pressed={inCompare}
                      title="최대 4개 비교함에 추가"
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-[8px] border px-2.5 py-1.5 text-xs transition-colors ${
                        inCompare
                          ? 'border-[#1A1919] bg-[#1A1919] text-[#E4F222]'
                          : 'border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919]/75 hover:bg-[#F3F1EE]'
                      }`}
                    >
                      <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{inCompare ? '비교 선택됨' : '비교'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedHub(hub)}
                      className="cursor-pointer rounded-[8px] bg-[#1A1919] px-3 py-1.5 text-xs text-[#FDFDFC] hover:bg-[#323030] transition-colors"
                    >
                      상세 · 스니펫
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Floating Compare Dock when 1..4 hubs are selected */}
      {compareIds.length > 0 && (
        <div className="sticky bottom-4 z-20 mx-auto max-w-2xl rounded-[12px] bg-[#1A1919] text-[#FDFDFC] px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3 border border-white/10">
          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#E4F222] tnum font-semibold text-[#1A1919]">
              {compareIds.length}
            </span>
            <span>개 허브 비교 선택됨 (최대 4개)</span>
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
              href={`/compare?type=hubs&ids=${encodeURIComponent(compareIds.join(','))}`}
              className="rounded-[8px] bg-[#E4F222] px-3.5 py-1.5 text-xs font-semibold text-[#1A1919] hover:bg-[#D9E815] transition-colors"
            >
              나란히 비교하기 →
            </a>
          </div>
        </div>
      )}

      <HubDetailDrawer hub={selectedHub} onClose={() => setSelectedHub(null)} />
    </div>
  );
}
