import React, { useEffect, useRef } from 'react';
import {
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { Plan } from '../../shared/schema';
import {
  formatMonthlyUsd,
  formatUtcTimestamp,
  PLAN_CATEGORY_LABELS,
  PRICE_TIER_LABELS,
  QUOTA_TYPE_LABELS,
  OVERAGE_POLICY_LABELS,
  STATUS_LABELS,
} from '../lib/format';

interface PlanDetailDrawerProps {
  plan: Plan | null;
  onClose: () => void;
}

export function PlanDetailDrawer({ plan, onClose }: PlanDetailDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (plan) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [plan]);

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
  }, [plan]);

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="plan-drawer"
      aria-labelledby="plan-drawer-title"
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {plan && (
        <div className="flex h-full flex-col">
          <div className="border-b border-[#E4E1DA] bg-[#F3F1EE] px-6 py-5">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="ledger-label">
                    {PLAN_CATEGORY_LABELS[plan.category]}
                  </span>
                  <span className="rounded-full bg-[#F3F1EE] border border-[#E4E1DA] px-2 py-0.5 tnum text-[10px] text-[#1A1919]/70">
                    {PRICE_TIER_LABELS[plan.priceTier]}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 tnum text-[11px] font-medium ${
                      plan.status === 'active'
                        ? 'bg-[#1A1919] text-[#FDFDFC]'
                        : 'bg-[#FEF3EB] text-[#9A3412] border border-[#F5D0B5]'
                    }`}
                  >
                    {STATUS_LABELS[plan.status]}
                  </span>
                </div>
                <h2
                  id="plan-drawer-title"
                  className="text-2xl font-normal tracking-[-0.03em] text-[#1A1919]"
                >
                  {plan.vendor} {plan.name}
                </h2>
                <p className="text-sm text-[#1A1919]/70">{plan.id}</p>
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

          <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
            {plan.cautionReason && (
              <div className="rounded-[12px] border border-[#F5D0B5] bg-[#FEF3EB] p-4 flex items-start gap-3">
                <ShieldAlert className="h-5 w-5 text-[#9A3412] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#9A3412] tnum">
                    주의 · 운영 상태 경고
                  </p>
                  <p className="text-sm text-[#9A3412]">{plan.cautionReason}</p>
                </div>
              </div>
            )}

            <section aria-label="요금 원장" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="ledger-label">PLAN FEE LEDGER</span>
                <span className="tnum text-xs text-[#1A1919]/55">
                  UNIT: USD / MONTH
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5">
                  <div className="ledger-label">월 요금</div>
                  <div className="mt-1 tnum text-lg font-medium text-[#1A1919]">
                    {formatMonthlyUsd(plan.monthlyPriceUsd)}/월
                  </div>
                </div>

                <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5">
                  <div className="ledger-label">연간 월 환산액</div>
                  <div className="mt-1 tnum text-lg font-medium text-[#1A1919]">
                    {plan.annualMonthlyPriceUsd === null
                      ? '미공개'
                      : `${formatMonthlyUsd(plan.annualMonthlyPriceUsd)}/월`}
                  </div>
                </div>

                <div className="rounded-[12px] border border-[#E4E1DA] bg-[#F3F1EE] p-3.5">
                  <div className="ledger-label">과금 단위</div>
                  <div className="mt-1 tnum text-lg font-medium text-[#1A1919]">
                    {QUOTA_TYPE_LABELS[plan.quotaType]}
                  </div>
                </div>
              </div>

              <div className="rounded-[12px] border border-[#E4E1DA] bg-[#FDFDFC] divide-y divide-[#E4E1DA]">
                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60">가격대 티어</span>
                  <span className="text-sm text-[#1A1919]">{PRICE_TIER_LABELS[plan.priceTier]}</span>
                </div>

                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60 shrink-0">공식 한도 요약</span>
                  <span className="text-sm text-[#1A1919] text-right">
                    {plan.quotaSummary ?? '미공개'}
                  </span>
                </div>

                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60">초과 과금 정책</span>
                  <span className="text-sm font-medium text-[#1A1919]">
                    {OVERAGE_POLICY_LABELS[plan.overagePolicy]}
                  </span>
                </div>

                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-1">
                  <span className="text-xs font-medium text-[#1A1919]/60 shrink-0">적합 작업</span>
                  <span className="text-sm text-[#1A1919] text-right">
                    {plan.bestForTasks.join(' · ')}
                  </span>
                </div>
              </div>
            </section>

            <section aria-label="포함 모델 목록" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="ledger-label flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#1A1919]" aria-hidden="true" />
                  INCLUDED MODELS ({plan.includedModelIds.length})
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {plan.includedModelIds.map((id) => (
                  <a
                    key={id}
                    href="/models"
                    className="rounded-[4px] border border-[#E4E1DA] bg-[#F3F1EE] px-2 py-0.5 tnum text-[11px] text-[#1A1919]/80 hover:border-[#1A1919]"
                  >
                    {id}
                  </a>
                ))}
              </div>
            </section>

            <section aria-label="1차 공식 출처" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="ledger-label flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#1A1919]" aria-hidden="true" />
                  1ST-PARTY OFFICIAL SOURCES ({plan.sourceUrls.length})
                </span>
              </div>
              <ul className="space-y-1.5">
                {plan.sourceUrls.map((url) => (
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
                마지막 자동 검증 시각: {formatUtcTimestamp(plan.lastVerifiedAt)}
              </p>
            </section>
          </div>

          <div className="border-t border-[#E4E1DA] bg-[#F3F1EE] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <a
              href={`/compare?type=plans&ids=${encodeURIComponent(plan.id)}`}
              className="inline-flex items-center justify-center rounded-[8px] border border-[#1A1919]/20 bg-[#FDFDFC] px-4 py-2 text-xs font-medium text-[#1A1919] hover:bg-[#EAE7E1] transition-colors"
            >
              비교표에서 나란히 보기
            </a>
            <span className="tnum text-xs text-[#1A1919]/55">
              {plan.vendor} 공식 요금제 페이지에서 확인
            </span>
          </div>
        </div>
      )}
    </dialog>
  );
}
