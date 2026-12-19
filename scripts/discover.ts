/**
 * ValueRate AI — 주간 신규 저비용 모델·구독 요금제 변경 발굴 (GitHub Actions weekly-discover)
 *
 * 소스:
 *  - GitHub 토픽(low-cost-llm, ai-subscription, llm-pricing) 스타 상위 프로젝트
 *  - 벤더 공식 요금제 페이지·채널 변경 감지 (보고 전용)
 *
 * 발굴 결과는 data/discovered-candidates.json에 기록되고,
 * 워크플로가 GitHub PR을 생성한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  DiscoveredCandidateSchema,
  PlansDatasetSchema,
  isFirstPartyUrl,
  type DiscoveredCandidate,
  type Plan,
} from '../shared/schema';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface DiscoverReport {
  dryRun: boolean;
  ranAt: string;
  failures: { source: string; url: string; error: string }[];
  candidates: DiscoveredCandidate[];
  skippedExisting: string[];
  planChangeNotes: string[];
}

const TOPICS = ['low-cost-llm', 'ai-subscription', 'llm-pricing'] as const;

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
      suggestedCategory: 'general',
      pricingSummary: item.description ?? '',
      discoveredFrom: 'github-topic',
      discoveredAt: nowIso,
    };
    out.push(candidate);
  }
  return out;
}

export function extractGithubReposFromHtml(html: string): string[] {
  const repos: string[] = [];
  const re = /https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    repos.push(m[1]);
  }
  return repos;
}

export interface RunDiscoverOptions {
  dryRun?: boolean;
  offline?: boolean;
  fetchFn?: FetchFn;
  plans?: Plan[];
  now?: Date;
  rootDir?: string;
  timeoutMs?: number;
}

export async function runDiscover(options: RunDiscoverOptions = {}): Promise<DiscoverReport> {
  const dryRun = options.dryRun ?? false;
  const offline = options.offline ?? false;
  const fetchFn: FetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 15000;
  const now = options.now ?? new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const rootDir = options.rootDir ?? process.cwd();

  const plans: Plan[] =
    options.plans ??
    PlansDatasetSchema.parse(
      JSON.parse(readFileSync(resolve(rootDir, 'data/plans.json'), 'utf-8'))
    );

  const failures: { source: string; url: string; error: string }[] = [];
  const candidates: DiscoveredCandidate[] = [];
  const skippedExisting: string[] = [];
  const planChangeNotes: string[] = [];

  const existingSlugs = new Set(plans.map((p) => p.id));
  const existingRepos = new Set<string>();

  if (!offline) {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    for (const topic of TOPICS) {
      const url = `https://api.github.com/search/repositories?q=topic:${topic}&sort=stars&order=desc&per_page=10`;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let res: Response;
        try {
          res = await fetchFn(url, { signal: controller.signal, headers });
        } finally {
          clearTimeout(timer);
        }
        if (!res.ok) {
          failures.push({ source: `github-topic:${topic}`, url, error: `HTTP ${res.status}` });
          continue;
        }
        const payload = await res.json();
        const found = parseGithubSearch(payload, existingSlugs, existingRepos, nowIso, topic);
        for (const c of found) {
          existingRepos.add((c.githubUrl ?? '').toLowerCase().replace('https://github.com/', ''));
          candidates.push(c);
        }
      } catch (err) {
        failures.push({
          source: `github-topic:${topic}`,
          url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    // 벤더 공식 요금제 페이지 변경 감지 (보고 전용) — 1차 도메인만
    const planUrls = [...new Set(plans.flatMap((p) => p.sourceUrls))].filter(isFirstPartyUrl).slice(0, 6);
    for (const url of planUrls) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let res: Response;
        try {
          res = await fetchFn(url, { signal: controller.signal, headers: { 'User-Agent': 'ValueRateAI-Discover/1.0' } });
        } finally {
          clearTimeout(timer);
        }
        if (!res.ok) {
          failures.push({ source: 'plan-page', url, error: `HTTP ${res.status}` });
          continue;
        }
        planChangeNotes.push(`요금제 페이지 수집 OK (변경 비교는 수동 확인): ${url}`);
      } catch (err) {
        failures.push({
          source: 'plan-page',
          url,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const report: DiscoverReport = {
    dryRun,
    ranAt: nowIso,
    failures,
    candidates,
    skippedExisting,
    planChangeNotes,
  };

  if (!dryRun) {
    mkdirSync(resolve(rootDir, 'data'), { recursive: true });
    writeFileSync(
      resolve(rootDir, 'data/discovered-candidates.json'),
      `${JSON.stringify(candidates, null, 2)}\n`,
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
  console.log(JSON.stringify({ ...report, candidates: report.candidates.length }, null, 2));
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(
      process.env.GITHUB_OUTPUT,
      `candidates=${report.candidates.length}\n`,
      { encoding: 'utf-8', flag: 'a' }
    );
  }
}
