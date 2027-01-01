import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserData } from '../../types';
import DuoMascot from '../icons/DuoMascot';
import { ChatIcon } from '../icons/CommonIcons';

interface DuoReviewProps {
  userData: UserData;
}

const REVIEW_CACHE_KEY = 'duoeye_ai_review';

function buildReviewCacheKey(userData: UserData): string {
  return [
    userData.learningLanguage,
    userData.totalXp,
    userData.streak,
    userData.xpToday ?? 0,
    userData.weeklyXp ?? 0,
    userData.isPlus ? 1 : 0,
    userData.courses?.length ?? 0,
  ].join('|');
}

function readCachedReview(key: string): string | null {
  try {
    const raw = sessionStorage.getItem(REVIEW_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: string; analysis?: string };
    if (parsed?.key === key && typeof parsed.analysis === 'string' && parsed.analysis.trim()) {
      return parsed.analysis;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedReview(key: string, analysis: string): void {
  try {
    sessionStorage.setItem(REVIEW_CACHE_KEY, JSON.stringify({ key, analysis }));
  } catch {
    // ignore storage errors
  }
}

export default function DuoReview({ userData }: DuoReviewProps) {
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const userDataRef = useRef(userData);

  userDataRef.current = userData;
  const cacheKey = buildReviewCacheKey(userData);

  const fetchAnalysis = useCallback(async (force = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (!force) {
      const cached = readCachedReview(cacheKey);
      if (cached) {
        setAnalysis(cached);
        setError(null);
        setLoading(false);
        return;
      }
    }

    setLoading(true);
    setError(null);

    try {
      const currentUserData = userDataRef.current;
      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // 仅发送生成点评所需的摘要字段，避免把完整历史流水传给接口导致请求体过大
          userData: {
            accountAgeDays: currentUserData.accountAgeDays,
            isPlus: currentUserData.isPlus,
            streak: currentUserData.streak,
            totalXp: currentUserData.totalXp,
            courses: currentUserData.courses,
            learningLanguage: currentUserData.learningLanguage,
            xpToday: currentUserData.xpToday,
            weeklyXp: currentUserData.weeklyXp,
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || '获取点评失败');
      }

      const data = await response.json();
      const nextAnalysis = typeof data.analysis === 'string' ? data.analysis : '';
      setAnalysis(nextAnalysis);
      if (nextAnalysis) writeCachedReview(cacheKey, nextAnalysis);
    } catch (requestError) {
      if (controller.signal.aborted) return;
      setError(requestError instanceof Error ? requestError.message : '获取点评失败');
      setAnalysis(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [cacheKey]);

  useEffect(() => {
    fetchAnalysis(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchAnalysis]);

  return (
    <section className="h-full flex flex-col group relative overflow-hidden rounded-apple-xl border border-white/70 bg-[linear-gradient(180deg,rgba(255,255,255,0.96),rgba(248,249,252,0.94))] p-6 shadow-[0_12px_28px_rgba(15,23,42,0.05)] transition-[transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-[0_18px_36px_rgba(15,23,42,0.09)] dark:border-transparent dark:[background-clip:border-box] dark:bg-[linear-gradient(180deg,rgba(58,58,60,0.92),rgba(28,28,30,0.96))] dark:shadow-none dark:hover:shadow-[0_18px_36px_rgba(0,0,0,0.26)]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(20,184,166,0.14),transparent_44%),radial-gradient(circle_at_bottom_right,rgba(168,85,247,0.1),transparent_48%)] opacity-90 transition-opacity duration-200 group-hover:opacity-100 dark:bg-[radial-gradient(circle_at_top_left,rgba(20,184,166,0.2),transparent_42%),radial-gradient(circle_at_bottom_right,rgba(168,85,247,0.16),transparent_46%)] dark:opacity-100"
      />

      <div className="relative flex-1 flex flex-col">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 items-center justify-center transition-transform duration-200 group-hover:scale-[1.03]">
              <ChatIcon className="h-7 w-7" />
            </div>
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-apple-dark1 dark:text-white whitespace-nowrap">多儿点评</h2>
              <p className="mt-1 text-sm text-apple-gray6 dark:text-apple-dark6">用简短总结告诉你今天的学习状态</p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold tracking-[0.18em] transition-colors duration-200 ${
              loading
                ? 'bg-[#1cb0f6]/12 text-[#147fb2] dark:bg-[#1cb0f6]/16 dark:text-[#8ddcff]'
                : error
                  ? 'bg-[#ff4b4b]/10 text-[#d84343] dark:bg-[#ff4b4b]/14 dark:text-[#ff9a9a]'
                  : 'bg-[#58cc02]/10 text-[#3d8f09] dark:bg-[#58cc02]/15 dark:text-[#b6ef89]'
            }`}
          >
            {loading ? 'ANALYZING' : error ? 'ERROR' : 'READY'}
          </span>
        </div>

        <div className="relative min-h-[160px] flex-1 flex flex-row items-start gap-5 rounded-[24px] border border-white/70 bg-white/88 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] transition-colors duration-200 group-hover:border-white/90 group-hover:bg-white/92 dark:border-transparent dark:group-hover:border-transparent dark:[background-clip:border-box] dark:bg-white/6 dark:shadow-none dark:group-hover:bg-white/8">
          <div className="flex-shrink-0">
            <div className="flex h-24 w-20 items-center justify-center rounded-[22px] border border-black/[0.03] bg-white p-2 shadow-[0_6px_16px_rgba(15,23,42,0.05)] dark:border-white/10 dark:bg-white/10 dark:shadow-none">
              <DuoMascot className={`h-16 w-16 ${loading ? 'animate-bounce' : ''}`} />
            </div>
          </div>

          <div className="flex-1 min-w-0">
            {error ? (
              <div className="space-y-3">
                <p className="text-sm leading-7 text-apple-gray6 dark:text-apple-dark6">{error}</p>
                <button
                  id="btn-retry-review"
                  onClick={() => fetchAnalysis(true)}
                  className="inline-flex items-center rounded-full border border-black/5 bg-white px-4 py-2 text-sm font-semibold text-apple-dark1 shadow-[0_4px_12px_rgba(15,23,42,0.04)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_8px_18px_rgba(15,23,42,0.08)] dark:border-white/10 dark:bg-white/8 dark:text-white"
                >
                  重试
                </button>
              </div>
            ) : (
              <div className="relative">
                <p className={`text-sm leading-7 text-apple-dark1 transition-opacity duration-200 dark:text-white/90 ${loading ? 'opacity-0' : 'opacity-100'}`}>
                  {analysis || '暂时还没有可展示的点评。'}
                </p>

                {loading ? (
                  <div className="absolute inset-0 flex flex-col justify-center gap-3 animate-pulse">
                    <div className="h-4 w-2/3 rounded-full bg-black/5 dark:bg-white/10" />
                    <div className="h-4 w-full rounded-full bg-black/5 dark:bg-white/10" />
                    <div className="h-4 w-5/6 rounded-full bg-black/5 dark:bg-white/10" />
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            id="btn-refresh-review"
            onClick={() => fetchAnalysis(true)}
            disabled={loading}
            className="inline-flex items-center whitespace-nowrap rounded-full bg-[#111827] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(17,24,39,0.14)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_24px_rgba(17,24,39,0.2)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0 disabled:hover:shadow-[0_8px_20px_rgba(17,24,39,0.14)] dark:bg-white dark:text-apple-dark1"
          >
            {loading ? '生成中...' : '刷新点评'}
          </button>
        </div>
      </div>
    </section>
  );
}
