import type { BriefingType, HubCategory, ModelModality, RecordStatus } from '../../shared/schema';

export function formatUsdRate(value: number | null, decimals = 2): string {
  if (value === null || Number.isNaN(value)) {
    return '미공개 (null)';
  }
  if (value === 0) {
    return '$0.00';
  }
  const precision =
    value < 0.01 ? 4 : value < 0.1 ? 3 : value % 0.01 !== 0 ? 4 : decimals;
  return `$${value.toFixed(precision).replace(/\.?0+$/, (m) => (m.includes('.') ? '.00' : ''))}`;
}

export function formatMonthlyUsd(value: number | null): string {
  if (value === null || Number.isNaN(value)) {
    return '미공개';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatContextTokens(tokens: number | null): string {
  if (tokens === null) return '미공개';
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(tokens / 1024)}K`;
}

export function formatUtcTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
  } catch {
    return iso;
  }
}

export const HUB_CATEGORY_LABELS: Record<HubCategory, string> = {
  'router-gateway': '라우터 & 게이트웨이',
  'agent-harness': '에이전트 & 하네스',
  'low-cost-inference': '저비용 추론 API',
};

export const MODEL_MODALITY_LABELS: Record<ModelModality, string> = {
  'text-coding': '텍스트 · 코딩',
  'audio-stt-tts': '음성 STT / TTS',
  'image-video': '이미지 · 비디오',
};

export const STATUS_LABELS: Record<RecordStatus, string> = {
  active: '검증 활성',
  caution: '제한 · 주의',
  retired: '종료 · 단종',
};

export const BRIEFING_TYPE_LABELS: Record<BriefingType, string> = {
  'price-drop': '가격 인하',
  'new-model': '신규 모델 출시',
  'hub-policy': '수수료 · 한도 변경',
  deprecation: '서비스 종료 · 주의',
};
