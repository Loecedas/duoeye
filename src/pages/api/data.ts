import type { APIRoute } from 'astro';
import {
  DuolingoDataError,
  getDuolingoUserData,
  normalizeUsername,
} from '../../services/duolingoDataLoader';
import { sanitizeTimeZone } from '../../utils/timezone';
import { getEnv } from '../../utils/env';
import { checkRateLimit, isAuthorized, isSameOriginRequest, readBodyWithLimit } from '../../utils/apiSecurity';

const DATA_RATE_LIMIT = 30;
const MAX_BODY_BYTES = 4096;

function jsonResponse(data: any, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
      ...headers
    },
  });
}

function resolveRequestTimeZone(request: Request): string {
  return sanitizeTimeZone(request.headers.get('x-user-timezone'));
}

function guardRequest(request: Request, locals?: any): Response | null {
  const siteUrl = getEnv('SITE_URL', locals);

  if (!isAuthorized(request, getEnv('API_SECRET_TOKEN', locals), siteUrl)) {
    return jsonResponse({ error: '未授权访问' }, 401);
  }

  if (!isSameOriginRequest(request, siteUrl)) {
    return jsonResponse({ error: '非法请求来源' }, 403);
  }

  const limit = checkRateLimit(request, 'data', DATA_RATE_LIMIT);
  if (!limit.ok) {
    return jsonResponse(
      { error: '请求过于频繁，请稍后再试' },
      429,
      { 'Retry-After': String(limit.retryAfter) },
    );
  }

  return null;
}

async function handleRequest(username: unknown, timeZone: string, locals?: any) {
  try {
    const data = await getDuolingoUserData(username, { timeZone, locals });
    return jsonResponse({ data }, 200);
  } catch (error: any) {
    if (error instanceof DuolingoDataError) {
      return jsonResponse({ error: error.message }, error.status);
    }

    console.error('[api/data] unexpected error', error);
    return jsonResponse({ error: '获取数据时出错，请稍后重试' }, 500);
  }
}

export const GET: APIRoute = async ({ url, request, locals }) => {
  const blocked = guardRequest(request, locals);
  if (blocked) return blocked;

  return handleRequest(
    normalizeUsername(url.searchParams.get('username'), locals),
    resolveRequestTimeZone(request),
    locals,
  );
};

export const POST: APIRoute = async ({ request, locals }) => {
  const blocked = guardRequest(request, locals);
  if (blocked) return blocked;

  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('application/json')) {
    return jsonResponse({ error: '不支持的请求类型' }, 415);
  }

  const bodyResult = await readBodyWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse({ error: bodyResult.error }, bodyResult.status);
  }

  let body: any = {};
  try {
    body = JSON.parse(bodyResult.text);
  } catch {
    return jsonResponse({ error: '请求格式无效' }, 400);
  }

  return handleRequest(
    normalizeUsername(body?.username, locals),
    resolveRequestTimeZone(request),
    locals,
  );
};
