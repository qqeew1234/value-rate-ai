import React, { useEffect, useMemo, useState } from 'react';
import { Award, Scale, Sparkles } from 'lucide-react';
import type { Hub, Model, ModelModality } from '../../shared/schema';
import { calculateMonthlyEstimates } from '../../shared/calculator';
import {
  formatContextTokens,
  formatFeeDeltaLabel,
  formatMonthlyUsd,
  MODEL_MODALITY_LABELS,
} from '../lib/format';

interface CostCalculatorProps {
  models: Model[];
  hubs: Hub[];
  compactPreview?: boolean;
}

const PRESETS = [
  {
    id: 'solo-dev',
    label: '개인 코딩 루프',
    monthlyRequests: 15000,
    avgInputTokens: 6000,
    avgOutputTokens: 1200,
  },
  {
    id: 'swe-team',
    label: '스타트업 SWE 팀 (5인)',
    monthlyRequests: 75000,
    avgInputTokens: 8000,
    avgOutputTokens: 1600,
  },
  {
    id: 'batch-pipeline',
    label: '대량 배치 · 에이전트 파이프라인',
    monthlyRequests: 250000,
    avgInputTokens: 4000,
    avgOutputTokens: 800,
  },
] as const;

const AGENT_OPTIONS = [
  { id: 'all', label: '모든 호환 에이전트 / 직접 API' },
  { id: 'opencode', label: 'OpenCode (CLI / Desktop)' },
  { id: 'kilo-code', label: 'Kilo Code (VS Code / CLI)' },
  { id: 'gemini-cli', label: 'Gemini CLI' },
  { id: 'openclaw', label: 'OpenClaw (MIT BYOK)' },
  { id: 'pi-agent', label: 'Pi Coding Agent (MIT BYOK)' },
  { id: 'hermes-agent', label: 'Hermes Agent (MIT BYOK)' },
] as const;

export function CostCalculator({
  models,
  hubs,
  compactPreview = false,
}: CostCalculatorProps) {
  const [monthlyRequests, setMonthlyRequests] = useState<number>(30000);
  const [avgInputTokens, setAvgInputTokens] = useState<number>(5000);
  const [avgOutputTokens, setAvgOutputTokens] = useState<number>(1200);
  const [preferredAgent, setPreferredAgent] = useState<string>('all');
  const [modality, setModality] = useState<'all' | ModelModality>('text-coding');

  useEffect(() => {
    if (compactPreview) return;
    const params = new URLSearchParams(window.location.search);
    const mod = params.get('modality');
    if (mod === 'text-coding' || mod === 'audio-stt-tts' || mod === 'image-video') {
      setModality(mod);
    }
  }, [compactPreview]);

  const estimates = useMemo(
    () =>
      calculateMonthlyEstimates(models, hubs, {
        monthlyRequests,
        avgInputTokens,
        avgOutputTokens,
        preferredAgent,
        modality,
      }),
    [models, hubs, monthlyRequests, avgInputTokens, avgOutputTokens, preferredAgent, modality]
  );

  const visibleRows = compactPreview ? estimates.slice(0, 5) : estimates;
  const bestRow = estimates[0] ?? null;

  const totalInputM = ((monthlyRequests * avgInputTokens) / 1_000_000).toFixed(1);
  const totalOutputM = ((monthlyRequests * avgOutputTokens) / 1_000_000).toFixed(1);

  return (
    <div className="space-y-6">
      {/* Input Panel (Ramp Brand DNA Visual Sliders) */}
      <section aria-label="월간 토큰 사용량 시뮬레이터 입력" className="surface-frame p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E4E1DA]">
          <div>
            <span className="ledger-label">MONTHLY SPEND SIMULATOR · MARKUP &amp; TOP-UP INCLUDED</span>
            <p className="text-sm text-[#1A1919]/70 mt-0.5">
              토큰 단가뿐 아니라 허브 마크업(%)과 카드 충전 수수료까지 반영한 실제 월 예상 청구액을 계산합니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setMonthlyRequests(preset.monthlyRequests);
                  setAvgInputTokens(preset.avgInputTokens);
                  setAvgOutputTokens(preset.avgOutputTokens);
                }}
                className="cursor-pointer rounded-full border border-[#E4E1DA] bg-[#F3F1EE] px-3 py-1 text-xs text-[#1A1919] hover:border-[#1A1919] transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Monthly Requests */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="calc-requests" className="text-xs font-medium text-[#1A1919]">
                월간 요청 수 (Requests/월)
              </label>
              <input
                id="calc-requests"
                type="number"
                min={100}
                max={2000000}
                step={500}
                value={monthlyRequests}
                onChange={(e) => setMonthlyRequests(Math.max(0, Number(e.target.value)))}
                className="w-28 rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE] px-2.5 py-1 text-right tnum text-xs font-medium text-[#1A1919]"
              />
            </div>
            <input
              type="range"
              aria-label="월간 요청 수 슬라이더"
              min={1000}
              max={300000}
              step={1000}
              value={Math.min(300000, monthlyRequests)}
              onChange={(e) => setMonthlyRequests(Number(e.target.value))}
              className="ramp-slider"
            />
            <div className="flex justify-between tnum text-[11px] text-[#1A1919]/50">
              <span>1,000회</span>
              <span>일 평균 {Math.round(monthlyRequests / 30).toLocaleString()}회</span>
              <span>300,000회</span>
            </div>
          </div>

          {/* Avg Input Tokens */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="calc-input-tokens" className="text-xs font-medium text-[#1A1919]">
                평균 입력 토큰 / 요청
              </label>
              <input
                id="calc-input-tokens"
                type="number"
                min={100}
                max={200000}
                step={250}
                value={avgInputTokens}
                onChange={(e) => setAvgInputTokens(Math.max(0, Number(e.target.value)))}
                className="w-28 rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE] px-2.5 py-1 text-right tnum text-xs font-medium text-[#1A1919]"
              />
            </div>
            <input
              type="range"
              aria-label="평균 입력 토큰 슬라이더"
              min={500}
              max={32000}
              step={500}
              value={Math.min(32000, avgInputTokens)}
              onChange={(e) => setAvgInputTokens(Number(e.target.value))}
              className="ramp-slider"
            />
            <div className="flex justify-between tnum text-[11px] text-[#1A1919]/50">
              <span>500 tok</span>
              <span>월 {totalInputM}M 입력</span>
              <span>32K tok</span>
            </div>
          </div>

          {/* Avg Output Tokens */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="calc-output-tokens" className="text-xs font-medium text-[#1A1919]">
                평균 출력 토큰 / 요청
              </label>
              <input
                id="calc-output-tokens"
                type="number"
                min={50}
                max={65536}
                step={100}
                value={avgOutputTokens}
                onChange={(e) => setAvgOutputTokens(Math.max(0, Number(e.target.value)))}
                className="w-28 rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE] px-2.5 py-1 text-right tnum text-xs font-medium text-[#1A1919]"
              />
            </div>
            <input
              type="range"
              aria-label="평균 출력 토큰 슬라이더"
              min={200}
              max={8000}
              step={100}
              value={Math.min(8000, avgOutputTokens)}
              onChange={(e) => setAvgOutputTokens(Number(e.target.value))}
              className="ramp-slider"
            />
            <div className="flex justify-between tnum text-[11px] text-[#1A1919]/50">
              <span>200 tok</span>
              <span>월 {totalOutputM}M 출력</span>
              <span>8,000 tok</span>
            </div>
          </div>
        </div>

        {/* Agent & Modality Selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#E4E1DA]">
          <div className="space-y-1.5">
            <label htmlFor="calc-agent" className="ledger-label block">
              선호 코딩 에이전트 · 하네스
            </label>
            <select
              id="calc-agent"
              value={preferredAgent}
              onChange={(e) => setPreferredAgent(e.target.value)}
              className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE] px-3 py-2 text-xs text-[#1A1919]"
            >
              {AGENT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="calc-modality" className="ledger-label block">
              대상 모델 모달리티
            </label>
            <select
              id="calc-modality"
              value={modality}
              onChange={(e) => setModality(e.target.value as 'all' | ModelModality)}
              className="w-full rounded-[8px] border border-[#E4E1DA] bg-[#F3F1EE] px-3 py-2 text-xs text-[#1A1919]"
            >
              <option value="text-coding">{MODEL_MODALITY_LABELS['text-coding']}</option>
              <option value="audio-stt-tts">{MODEL_MODALITY_LABELS['audio-stt-tts']}</option>
              <option value="image-video">{MODEL_MODALITY_LABELS['image-video']}</option>
              <option value="all">전체 모달리티 통합</option>
            </select>
          </div>
        </div>
      </section>

      {/* Best Recommendation Banner */}
      {bestRow && (
        <section
          aria-label="최저가 추천 조합"
          className="rounded-[12px] bg-[#1A1919] text-[#FDFDFC] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
        >
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E4F222] px-2.5 py-0.5 tnum text-[11px] font-semibold text-[#1A1919]">
                <Award className="h-3.5 w-3.5" aria-hidden="true" />
                LOWEST MONTHLY BILL #1
              </span>
              <span className="tnum text-xs text-white/65">
                월 입력 {totalInputM}M + 출력 {totalOutputM}M 토큰 기준
              </span>
            </div>
            <h2 className="text-xl font-normal tracking-[-0.02em]">
              {bestRow.modelName}{' '}
              <span className="text-[#E4F222]">× {bestRow.hubName}</span>
            </h2>
            <p className="text-xs text-white/70">
              원가 토큰 {formatMonthlyUsd(bestRow.hubTokenCostUsd)} + 충전 수수료{' '}
              {formatMonthlyUsd(bestRow.topupFeeUsd)} (실효 수수료율{' '}
              {bestRow.effectiveMarkupPercent !== null
                ? `${bestRow.effectiveMarkupPercent.toFixed(1)}%`
                : '미공개'}
              )
            </p>
            {bestRow.freeTierAvailable && bestRow.hubTokenCostUsd === 0 && (
              <p className="text-xs text-[#E4F222]">
                무료 티어 한도 내 요금입니다. 한도를 초과하면 과금될 수 있습니다 (한도 수치는 데이터에 없어 미반영).
              </p>
            )}
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <span className="tnum text-[11px] uppercase text-white/60 block">
                예상 월 청구액
              </span>
              <span className="tnum text-3xl font-normal text-[#E4F222]">
                {formatMonthlyUsd(bestRow.totalMonthlyUsd)}
              </span>
            </div>
            <a
              href={`/hubs?open=${encodeURIComponent(bestRow.hubId)}`}
              className="rounded-[8px] bg-[#E4F222] px-4 py-2.5 text-xs font-semibold text-[#1A1919] hover:bg-[#D9E815] whitespace-nowrap transition-colors"
            >
              연동 스니펫 열기
            </a>
          </div>
        </section>
      )}

      {/* Ranked Cost Ledger Table */}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby="calculator-ledger-caption"
        className="ledger-table-region"
      >
        <table
          className="ledger-table ledger-table-stacked"
          style={
            {
              '--label-1': '"경유 허브"',
              '--label-2': '"토큰 원가"',
              '--label-3': '"마크업·충전비"',
              '--label-4': '"월 최종 청구액"',
              '--label-5': '"무료 티어"',
            } as React.CSSProperties
          }
        >
          <caption id="calculator-ledger-caption" className="sr-only">
            모델 및 허브 조합별 월간 예상 청구액 최저가 순위표
          </caption>
          <thead>
            <tr className="border-b border-[#E4E1DA] text-left">
              <th className="px-4 py-3 ledger-label">순위 · 모델</th>
              <th className="px-4 py-3 ledger-label">경유 허브</th>
              <th className="px-4 py-3 ledger-label text-right">토큰 사용료</th>
              <th className="px-4 py-3 ledger-label text-right">마크업 + 충전 수수료</th>
              <th className="px-4 py-3 ledger-label text-right">월 최종 청구액</th>
              <th className="px-4 py-3 ledger-label">혜택 · 연결</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E1DA]">
            {visibleRows.map((row, idx) => {
              const extraFees = row.markupDeltaUsd + row.topupFeeUsd;
              return (
                <tr
                  key={`${row.modelId}-${row.hubId}`}
                  className={idx === 0 ? 'ledger-row-highlight' : 'hover:bg-[#F3F1EE]/45'}
                >
                  <th className="px-4 py-3.5 text-left font-medium text-[#1A1919]">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full tnum text-[11px] ${
                          idx === 0
                            ? 'bg-[#E4F222] font-semibold text-[#1A1919] ring-1 ring-[#1A1919]'
                            : 'bg-[#F3F1EE] text-[#1A1919]/70'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span>{row.modelName}</span>
                    </div>
                    <div className="pl-7 tnum text-[11px] font-normal text-[#1A1919]/55">
                      {row.provider} · CTX {formatContextTokens(row.contextWindow)}
                    </div>
                  </th>

                  <td data-col="1" className="px-4 py-3.5 text-xs text-[#1A1919]">
                    <a
                      href={`/hubs?open=${encodeURIComponent(row.hubId)}`}
                      className="font-medium underline decoration-[#1A1919]/30 underline-offset-4 hover:decoration-[#1A1919]"
                    >
                      {row.hubName.split(' (')[0]}
                    </a>
                    {row.routeNote && (
                      <div className="text-[11px] text-[#1A1919]/55 mt-0.5">
                        {row.routeNote}
                      </div>
                    )}
                  </td>

                  <td data-col="2" className="px-4 py-3.5 text-right tnum text-xs text-[#1A1919]">
                    {formatMonthlyUsd(row.hubTokenCostUsd)}
                  </td>

                  <td data-col="3" className="px-4 py-3.5 text-right tnum text-xs">
                    {extraFees < -0.001 ? (
                      <span className="rounded-[4px] bg-[#E4F222] px-1.5 py-0.5 font-medium text-[#1A1919] whitespace-nowrap">
                        {formatFeeDeltaLabel(extraFees)}
                      </span>
                    ) : extraFees <= 0.001 ? (
                      <span className="rounded-[4px] bg-[#E4F222] px-1.5 py-0.5 font-medium text-[#1A1919] whitespace-nowrap">
                        {formatFeeDeltaLabel(extraFees)}
                      </span>
                    ) : (
                      <span className="text-[#9A3412] whitespace-nowrap">
                        {formatFeeDeltaLabel(extraFees)}
                      </span>
                    )}
                  </td>

                  <td data-col="4" className="px-4 py-3.5 text-right tnum text-sm font-semibold text-[#1A1919]">
                    {formatMonthlyUsd(row.totalMonthlyUsd)}
                  </td>

                  <td data-col="5" className="px-4 py-3.5 text-xs">
                    <div className="flex items-center gap-1.5">
                      {row.freeTierAvailable && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F1EE] border border-[#E4E1DA] px-2 py-0.5 tnum text-[10px] text-[#1A1919]">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          무료 한도 병행
                        </span>
                      )}
                      <a
                        href={`/compare?type=hubs&ids=${encodeURIComponent(row.hubId)}`}
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[#E4E1DA] bg-[#FDFDFC] px-2 py-1 text-[11px] text-[#1A1919]/75 hover:bg-[#F3F1EE]"
                      >
                        <Scale className="h-3 w-3" aria-hidden="true" />
                        <span>비교</span>
                      </a>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {compactPreview && estimates.length > 5 && (
        <div className="flex justify-end">
          <a
            href="/calculator"
            className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#1A1919] px-4 py-2 text-xs text-[#FDFDFC] hover:bg-[#323030] transition-colors"
          >
            <span>전체 {estimates.length}개 모델 × 허브 조합 계산기 열기 →</span>
          </a>
        </div>
      )}
    </div>
  );
}
