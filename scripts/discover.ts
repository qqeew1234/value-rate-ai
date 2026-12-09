/**
 * ValueRate AI — 주간 신규 허브·에이전트 발굴 (GitHub Actions weekly-discover)
 *
 * 소스:
 *  - GitHub 토픽(coding-agent, llm-gateway, model-router) 최근 스타 급상승 프로젝트
 *  - OpenRouter / OpenCode 공식 문서·통합 페이지에서 발견되는 github.com 링크
 *
 * 발굴 결과는 data/discovered-candidates.json에 기록되고,
 * 워크플로가 GitHub PR을 생성한다. 관리자가 Merge하면 다음 날부터
 * 일일 동기화(daily-sync) 대상에 자동 포함된다 (hubs.json에 편입 시).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  DiscoveredCandidateSchema,
  HubsDatasetSchema,
  isFirstPartyUrl,
  type DiscoveredCandidate,
  type Hub,
} from '../shared/schema';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface DiscoverReport {
  dryRun: boolean;
  ranAt: string;
  failures: { source: string; url: string; error: string }[];
  candidates: DiscoveredCandidate[];
  skippedExisting: string[];
}

const TOPICS = ['coding-agent', 'llm-gateway', 'model-router'] as const;

const GithubSearchPayloadSchema = z.object({
  items: z
    .array(
      z.object({
        full_name: z.string(),
        html_url: z.string(),
        homepage: z.string().nullable().optional(),
        stargazers_count: z.number().optional(),
        license: z.object({ spdx_id: z.string().nullable().optional() }).nullable().optional(),
        description: z.string().nullable().optional(),
        topics: z.array(z.string()).optional(),
      }).passthrough()
    )
    .default([]),
});

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export function parseGithubSearch(
  payload: unknown,
  existingSlugs: Set<string>,
  existingRepos: Set<string>,
  nowIso: string,
  topic: string
): DiscoveredCandidate[] {
  const parsed = GithubSearchPayloadSchema.safeParse(payload);
  if (!parsed.success) return [];
  const out: DiscoveredCandidate[] = [];
  for (const item of parsed.data.items) {
    const repoSlug = slugify(item.full_name.split('/')[1] ?? item.full_name);
    if (existingSlugs.has(repoSlug) || existingRepos.has(item.full_name.toLowerCase())) {
      continue;
    }
    const homepage =
      item.homepage && item.homepage.startsWith('https://') ? item.homepage : item.html_url;
    const candidate: DiscoveredCandidate = {
      slug: repoSlug,
      name: item.full_name.split('/')[1] ?? item.full_name,
      homepageUrl: homepage,
      githubUrl: item.html_url,
      stars: item.stargazers_count ?? null,
      license: item.license?.spdx_id ?? null,
      suggestedCategory: topic === 'llm-gateway' || topic === 'model-router' ? 'router-gateway' : 'agent-harness',
      pricingSummary:
        item.description ??
        '공식 문서에서 요금 구조를 확인한 뒤 편입하세요 (미확인 정보는 null 처리).',
      discoveredFrom: 'github-topic',
      discoveredAt: nowIso,
    };
    if (DiscoveredCandidateSchema.safeParse(candidate).success) {
      out.push(candidate);
    }
  }
  return out;
}

/** 공식 문서 본문에서 github.com 저장소 링크를 추출한다 (화이트리스트 도메인만). */
export function extractGithubReposFromHtml(html: string): string[] {
  const matches = html.matchAll(/https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/g);
  const repos = new Set<string>();
  for (const m of matches) {
    const owner = m[1];
    const repo = m[2].replace(/["'<)\s].*$/, '');
    if (owner && repo && !['features', 'topics', 'orgs', 'login', 'signup'].includes(owner)) {
      repos.add(`${owner}/${repo}`);
    }
  }
  return [...repos];
}

export interface RunDiscoverOptions {
  dryRun?: boolean;
  offline?: boolean;
  fetchFn?: FetchFn;
  now?: Date;
  hubs?: Hub[];
  rootDir?: string;
  timeoutMs?: number;
}

export async function runDiscover(options: RunDiscoverOptions = {}): Promise<DiscoverReport> {
  const dryRun = options.dryRun ?? false;
  const offline = options.offline ?? false;
  const fetchFn: FetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 15000;
  const nowIso = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const rootDir = options.rootDir ?? process.cwd();

  const hubs: Hub[] =
    options.hubs ??
    HubsDatasetSchema.parse(JSON.parse(readFileSync(resolve(rootDir, 'data/hubs.json'), 'utf-8')));

  const existingSlugs = new Set(hubs.map((h) => h.id));
  const existingRepos = new Set(
    hubs.map((h) => h.githubRepo).filter((r): r is string => Boolean(r)).map((r) => r.toLowerCase())
  );

  const failures: DiscoverReport['failures'] = [];
  const candidates: DiscoveredCandidate[] = [];
  const skippedExisting: string[] = [];

  if (offline) {
    return { dryRun, ranAt: nowIso, failures, candidates, skippedExisting };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ValueRateAI-Discover/1.0',
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const fetchText = async (source: string, url: string, hdrs?: Record<string, string>) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, { signal: controller.signal, headers: hdrs ?? headers });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      return res;
    } catch (err) {
      failures.push({ source, url, error: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  // ---------- 소스 1: GitHub 토픽 급상승 ----------
  for (const topic of TOPICS) {
    const url = `https://api.github.com/search/repositories?q=topic:${topic}+stars:%3E50&sort=stars&order=desc&per_page=15`;
    const res = await fetchText(`github-topic:${topic}`, url);
    if (!res) continue;
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch (err) {
      failures.push({ source: `github-topic:${topic}`, url, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const found = parseGithubSearch(payload, existingSlugs, existingRepos, nowIso, topic);
    for (const c of found) {
      if (candidates.some((x) => x.slug === c.slug)) continue;
      candidates.push(c);
    }
  }

  // ---------- 소스 2: OpenRouter / OpenCode 공식 통합 문서의 GitHub 링크 ----------
  const partnerPages: { source: DiscoveredCandidate['discoveredFrom']; url: string }[] = [
    { source: 'openrouter-integrations', url: 'https://openrouter.ai/docs/integrations' },
    { source: 'opencode-partners', url: 'https://opencode.ai/docs/zen' },
  ];
  for (const page of partnerPages) {
    if (!isFirstPartyUrl(page.url)) continue;
    const res = await fetchText(page.source, page.url);
    if (!res) continue;
    let html = '';
    try {
      html = await res.text();
    } catch (err) {
      failures.push({ source: page.source, url: page.url, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    for (const repo of extractGithubReposFromHtml(html)) {
      const repoSlug = slugify(repo.split('/')[1] ?? repo);
      if (existingSlugs.has(repoSlug) || existingRepos.has(repo.toLowerCase())) {
        skippedExisting.push(repo);
        continue;
      }
      if (candidates.some((x) => x.slug === repoSlug)) continue;
      const candidate: DiscoveredCandidate = {
        slug: repoSlug,
        name: repo.split('/')[1] ?? repo,
        homepageUrl: `https://github.com/${repo}`,
        githubUrl: `https://github.com/${repo}`,
        stars: null,
        license: null,
        suggestedCategory: 'agent-harness',
        pricingSummary: '공식 통합/파트너 문서에서 발견됨 — 요금 구조는 공식 홈페이지 확인 후 편입하세요.',
        discoveredFrom: page.source,
        discoveredAt: nowIso,
      };
      if (DiscoveredCandidateSchema.safeParse(candidate).success) {
        candidates.push(candidate);
      }
    }
  }

  const report: DiscoverReport = {
    dryRun,
    ranAt: nowIso,
    failures,
    candidates: candidates.slice(0, 20),
    skippedExisting,
  };

  if (!dryRun) {
    mkdirSync(resolve(rootDir, 'data'), { recursive: true });
    writeFileSync(
      resolve(rootDir, 'data/discovered-candidates.json'),
      `${JSON.stringify(report.candidates, null, 2)}\n`,
      'utf-8'
    );
  }

  return report;
}

const isMain =
  process.argv[1]?.endsWith('discover.ts') || process.argv[1]?.endsWith('discover.js');

if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const offline = args.includes('--offline');
  const report = await runDiscover({ dryRun, offline });
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(
      process.env.GITHUB_OUTPUT,
      `candidates=${report.candidates.length}\nfailures=${report.failures.length}\n`,
      { encoding: 'utf-8', flag: 'a' }
    );
  }
}
