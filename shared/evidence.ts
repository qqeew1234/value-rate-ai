/**
 * LLM 근거 인용(evidenceQuote) 검증 공용 유틸.
 * HTML 엔티티·유니코드·천 단위 콤마·구두점 차이를 정규화로 흡수해
 * 정상 인용의 오탐 폐기를 막고, 날조 인용은 걸러낸다.
 */
export function normalizeEvidenceText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z][a-z0-9]+;/g, ' ')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/(\d)\s+%/g, '$1%')
    .replace(/[^a-z0-9$%.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 인용문이 원문에 실제로 있는지 검증한다.
 * 전체 인용이 안 맞으면 앞부분 5단어 연속 구간(shingle)으로 재확인한다.
 */
export function verifyEvidenceQuote(sourceText: string, quote: string | null): boolean {
  if (!quote) return false;
  const haystack = normalizeEvidenceText(sourceText);
  const needle = normalizeEvidenceText(quote);
  if (!needle) return false;
  if (haystack.includes(needle)) return true;
  const words = needle.split(' ').filter(Boolean);
  if (words.length < 5) return haystack.includes(needle);
  const windowCount = Math.min(5, words.length - 4);
  for (let i = 0; i < windowCount; i++) {
    if (haystack.includes(words.slice(i, i + 5).join(' '))) return true;
  }
  return false;
}
