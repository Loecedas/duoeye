import { getEnv } from './env';

/**
 * 解析站点对外访问地址。
 * 优先使用 SITE_URL 环境变量，其次使用经过白名单校验的 Host 头，避免 Host 头注入。
 */
export function resolveSiteUrl(request: Request, url: URL, locals?: any): string {
  const configured = getEnv('SITE_URL', locals).trim().replace(/\/+$/, '');
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // 忽略非法配置，回退到请求 Host
    }
  }

  const forwardedHost = request.headers.get('x-forwarded-host');
  const hostHeader = (forwardedHost || request.headers.get('host') || url.host)
    .split(',')[0]
    .trim();
  const safeHost = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(hostHeader) ? hostHeader : url.host;

  const forwardedProto = (request.headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const protocol = forwardedProto === 'http' ? 'http' : 'https';

  try {
    return new URL(`${protocol}://${safeHost}`).origin;
  } catch {
    return url.origin;
  }
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
