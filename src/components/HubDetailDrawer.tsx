import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { Hub } from '../../shared/schema';
import {
  formatMonthlyUsd,
  formatUtcTimestamp,
  HUB_CATEGORY_LABELS,
  STATUS_LABELS,
} from '../lib/format';

interface HubDetailDrawerProps {
  hub: Hub | null;
  onClose: () => void;
}

export function HubDetailDrawer({ hub, onClose }: HubDetailDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [activeSnippet, setActiveSnippet] = useState<'dotenv' | 'opencode'>('dotenv');
  const [copiedKey, setCopiedKey] = useState<'dotenv' | 'opencode' | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (hub) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [hub]);

  // Fallback for browsers where <dialog closedby="any"> is not yet implemented
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || typeof HTMLDialogElement === 'undefined') return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [hub]);

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    setCopiedKey(null);
    onClose();
  };

  const copySnippet = async (kind: 'dotenv' | 'opencode', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === kind ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API unavailable fallback
    }
  };

  const formatMarkup = (pct: number | null) => {
    if (pct === null) return '미공개 (null)';
    if (pct === 0) return '0% (원가 직결)';
    return `+${pct}%`;
  };

  const formatTopupFee = (pct: number | null, fixed: number | null) => {
    if (pct === null && fixed === null) return '미공개 (null)';
    if ((pct ?? 0) === 0 && (fixed ?? 0) === 0) return '0% ($0.00)';
    const parts: string[] = [];
    if (pct !== null && pct > 0) parts.push(`${pct}%`);
    if (fixed !== null && fixed > 0) parts.push(`$${fixed.toFixed(2)}`);
    return parts.join(' + ');
  };

  return (
    <dialog
      ref={dialogRef}
      className="hub-drawer"
      aria-labelledby="hub-drawer-title"
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {hub && (
        <div className="flex h-full flex-col">
          {/* Top Drawer Header */}
          <div className="border-b border-[#E4E1DA] bg-[#F3F1EE] px-6 py-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="ledger-label">
                    {HUB_CATEGORY_LABELS[hub.category]}
                  </span>
                  {hub.attributes.zeroMarkup && hub.status === 'active' && (
                    <span className="rounded-full bg-[#E4F222] px-2.5 py-0.5 tnum text-[11px] font-semibold text-[#1A1919]">
                      0% MARKUP
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 tnum text-[11px] font-medium ${
                      hub.status === 'active'
                        ? 'bg-[#1A1919] text-[#FDFDFC]'
                        : 'bg-[#FEF3EB] text-[#9A3412] border border-[#F5D0B5]'
                    }`}
                  >
                    {STATUS_LABELS[hub.status]}
                  </span>
                </div>
                <h1
                  id="hub-drawer-title"
                  className="text-2xl font-normal tracking-[-0.03em] text-[#1A1919]"
                >
                  {hub.name}
                </h1>
                <p className="text-sm text-[#1A1919]/70">{hub.tagline}</p>
              </div>

              <form method="dialog">
                <button
                  value="cancel"
                  autoFocus
                  aria-label="상세 드로어 닫기"
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#E4E1DA] bg-[#FDFDFC] text-[#1A1919] hover:bg-[#EAE7E1] transition-colors"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
            {hub.cautionReason && (
              <div className="rounded-[12px] border border-[#F5D0B5] bg-[#FEF3EB] p-4 flex items-start gap-3">
                <ShieldAlert className="h-5 w-5 text-[#9A3412] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#9A3412] tnum">
                    주의 · 운영 상태 경고
                  </p>
                  <p className="text-sm text-[#9A3412]">{hub.cautionReason}</p>
                </div>
              </div>
            )}

            <p className="text-[15px] leading-relaxed text-[#1A1919]/85">
              {hub.description}
            </p>

            {/* Fee & Pricing Ledger Grid */}
            <section aria-label="요금 및 수수료 명세" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="ledger-label">FEE &amp; QUOTA LEDGER</span>
                <span className="tnum text-xs text-[#1A1919]/55">
                  UNIT: {hub.pricing.billingUnit.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5">
                  <div className="ledger-label">플랫폼 구독료</div>
                  <div className="mt-1 tnum text-lg font-medium text-[#1A1919]">
                    {hub.pricing.subscriptionMonthlyUsd === null
                      ? '미공개 (null)'
                      : `${formatMonthlyUsd(hub.pricing.subscriptionMonthlyUsd)}/월`}
                  </div>
                </div>

                <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5">
                  <div className="ledger-label">토큰 마크업</div>
                  <div className="mt-1 tnum text-lg font-medium text-[#1A1919]">
                    {formatMarkup(hub.pricing.tokenMarkupPercent)}
                  </div>
                </div>

                <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5">
                  <div className="ledger-label">충전 수수료</div>
                  <div className="mt-1 tnum text-lg font-medium text-[#1A1919]">
                    {formatTopupFee(
                      hub.pricing.topupFeePercent,
                      hub.pricing.topupFixedFeeUsd
                    )}
                  </div>
                </div>
              </div>

              <div className="rounded-[12px] border border-[#E4E1DA] bg-[#FDFDFC] divide-y divide-[#E4E1DA]">
                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60">과금 구조 요약</span>
                  <span className="text-sm text-[#1A1919]">{hub.pricing.subscriptionNote}</span>
                </div>

                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60">무료 / 체험 한도</span>
                  <span className="text-sm text-[#1A1919]">
                    {hub.pricing.freeTierSummary ?? '해당 없음 (null)'}
                  </span>
                </div>

                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-[#1A1919]" aria-hidden="true" />
                    누적 과금 해금 혜택
                  </span>
                  <span className="text-sm font-medium text-[#1A1919]">
                    {hub.pricing.unlockBenefitSummary ?? '별도 해금 단계 없음 (null)'}
                  </span>
                </div>

                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60">ZDR (데이터 비보관)</span>
                  <span className="tnum text-xs text-[#1A1919]">
                    {hub.attributes.zdrSupported === true
                      ? '지원 확인 (1st-Party Verified)'
                      : hub.attributes.zdrSupported === false
                        ? '미지원 / 학습 활용 주의'
                        : '공식 문서 미명시 (null)'}
                  </span>
                </div>
              </div>
            </section>

            {/* Integration Snippets (.env / opencode.json) */}
            <section aria-label="연동 설정 스니펫" className="space-y-2.5">
              <div className="flex items-center justify-between border-b border-[#E4E1DA]">
                <div role="tablist" aria-label="연동 스니펫 형식 선택" className="flex gap-4">
                  <button
                    type="button"
                    role="tab"
                    id="tab-snippet-dotenv"
                    aria-selected={activeSnippet === 'dotenv'}
                    onClick={() => setActiveSnippet('dotenv')}
                    className="snippet-tab pb-2.5 tnum text-xs uppercase tracking-wider text-[#1A1919]/70"
                  >
                    .env 환경변수
                  </button>
                  <button
                    type="button"
                    role="tab"
                    id="tab-snippet-opencode"
                    aria-selected={activeSnippet === 'opencode'}
                    onClick={() => setActiveSnippet('opencode')}
                    className="snippet-tab pb-2.5 tnum text-xs uppercase tracking-wider text-[#1A1919]/70"
                  >
                    opencode.json
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    copySnippet(
                      activeSnippet,
                      activeSnippet === 'dotenv'
                        ? hub.snippets.dotenv
                        : hub.snippets.opencodeJson
                    )
                  }
                  className="mb-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] bg-[#1A1919] px-3 py-1.5 tnum text-xs text-[#FDFDFC] hover:bg-[#323030] transition-colors"
                >
                  {copiedKey === activeSnippet ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#E4F222]" aria-hidden="true" />
                      <span>복사됨</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>스니펫 복사</span>
                    </>
                  )}
                </button>
              </div>

              <div
                role="tabpanel"
                aria-labelledby="tab-snippet-dotenv"
                hidden={activeSnippet !== 'dotenv'}
              >
                <div className="rounded-[12px] bg-[#1A1919] p-4 overflow-x-auto">
                  <pre className="tnum text-xs leading-relaxed text-[#FDFDFC]">
                    <code>{hub.snippets.dotenv}</code>
                  </pre>
                </div>
              </div>

              <div
                role="tabpanel"
                aria-labelledby="tab-snippet-opencode"
                hidden={activeSnippet !== 'opencode'}
              >
                <div className="rounded-[12px] bg-[#1A1919] p-4 overflow-x-auto">
                  <pre className="tnum text-xs leading-relaxed text-[#FDFDFC]">
                    <code>{hub.snippets.opencodeJson}</code>
                  </pre>
                </div>
              </div>
            </section>

            {/* 1st-Party Official Source URLs */}
            <section aria-label="1차 공식 출처" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="ledger-label flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#1A1919]" aria-hidden="true" />
                  1ST-PARTY OFFICIAL SOURCES ({hub.sourceUrls.length})
                </span>
                {hub.latestReleaseTag && (
                  <span className="inline-flex items-center gap-1 rounded-[4px] bg-[#F3F1EE] border border-[#E4E1DA] px-2 py-0.5 tnum text-[11px] text-[#1A1919]">
                    <GitBranch className="h-3 w-3" aria-hidden="true" />
                    {hub.latestReleaseTag}
                  </span>
                )}
              </div>

              <ul className="space-y-1.5">
                {hub.sourceUrls.map((url) => (
                  <li key={url}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE]/60 px-3.5 py-2.5 tnum text-xs text-[#1A1919] hover:border-[#1A1919]/40 hover:bg-[#F3F1EE] transition-colors"
                    >
                      <span className="truncate">{url}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#1A1919]/60" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>

              <p className="tnum text-[11px] text-[#1A1919]/55">
                마지막 자동 검증 시각: {formatUtcTimestamp(hub.lastVerifiedAt)}
              </p>
            </section>
          </div>

          {/* Bottom Action Bar */}
          <div className="border-t border-[#E4E1DA] bg-[#F3F1EE] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <a
              href={`/compare?type=hubs&ids=${encodeURIComponent(hub.id)}`}
              className="inline-flex items-center justify-center rounded-[8px] border border-[#1A1919]/20 bg-[#FDFDFC] px-4 py-2 text-xs font-medium text-[#1A1919] hover:bg-[#EAE7E1] transition-colors"
            >
              비교표에서 나란히 보기
            </a>
            <a
              href={hub.homepageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#E4F222] px-4 py-2 text-xs font-semibold text-[#1A1919] hover:bg-[#D9E815] transition-colors"
            >
              <span>공식 콘솔 · 사이트 이동</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </dialog>
  );
}
