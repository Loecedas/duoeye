/**
 * API 路由安全工具：限流、来源校验、可选访问令牌校验。
 * 注意：限流为单实例内存计数，在 Serverless / Workers 多实例场景下仅作基础防护。
 */

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateLimitEntry>();
const MAX_BUCKETS = 2000;

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

export function checkRateLimit(
  request: Request,
  scope: string,
  limit: number,
  windowMs = 60_000,
): { ok: boolean; retryAfter: number } {
  const now = Date.now();

  if (buckets.size > MAX_BUCKETS) {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
    // 清理过期项后仍超出上限时，淘汰最早创建的记录，避免内存无限增长
    while (buckets.size > MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  const key = `${scope}:${getClientIp(request)}`;
  const entry = buckets.get(key);

  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }

  if (entry.count >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }

  entry.count += 1;
  return { ok: true, retryAfter: 0 };
}

function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  const maxLength = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;

  for (let i = 0; i < maxLength; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }

  return diff === 0;
}

/**
 * 读取请求体并限制最大字节数，避免在检查大小前将超大请求体完整读入内存。
 */
export async function readBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413; error: string }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: '请求内容过大' };
    }
  }

  if (!request.body) {
    return { ok: true, text: '' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel errors
        }
        return { ok: false, status: 413, error: '请求内容过大' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: '请求体读取失败' };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder().decode(merged) };
}

function isSameOriginBrowserRequest(request: Request, siteUrl?: string): boolean {
  const fetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();

  if (fetchSite) {
    // 浏览器发起的本站页面请求，用于保证内置前端在开启 API_SECRET_TOKEN 后仍可正常工作
    return fetchSite === 'same-origin' && isSameOriginRequest(request, siteUrl);
  }

  // 兼容不支持 Sec-Fetch-Site 的旧浏览器：无 Origin 且 Referer 同源
  if (request.headers.get('origin')) return false;
  const referer = request.headers.get('referer');
  if (!referer) return false;

  try {
    const refererUrl = new URL(referer);
    const requestUrl = new URL(request.url);
    return refererUrl.host.toLowerCase() === requestUrl.host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * 如果配置了 API_SECRET_TOKEN，则要求请求携带 `x-api-token` 或 `Authorization: Bearer <token>`；
 * 本站页面发起的同源浏览器请求会放行（前端不持有密钥），避免开启 Token 后内置仪表盘不可用。
 * 未配置时保持公开访问（默认行为不变）。
 */
export function isAuthorized(request: Request, expectedToken: string, siteUrl?: string): boolean {
  if (!expectedToken) return true;

  const authHeader = request.headers.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const provided = request.headers.get('x-api-token')?.trim() || bearerToken;

  if (provided && timingSafeEqual(provided, expectedToken)) return true;

  return isSameOriginBrowserRequest(request, siteUrl);
}

/**
 * 对带 Origin 头的跨站请求做同源校验，降低被第三方站点滥用接口的风险。
 */
export function isSameOriginRequest(request: Request, siteUrl?: string): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  if (origin === 'null') return false;

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }

  const allowedHosts = new Set<string>();
  const forwardedHost = request.headers.get('x-forwarded-host');
  const host = request.headers.get('host');
  if (host) allowedHosts.add(host.split(',')[0].trim().toLowerCase());
  if (forwardedHost) allowedHosts.add(forwardedHost.split(',')[0].trim().toLowerCase());

  if (siteUrl) {
    try {
      allowedHosts.add(new URL(siteUrl).host.toLowerCase());
    } catch {
      // ignore invalid configured URL
    }
  }

  return allowedHosts.has(originHost);
}
