import type { APIRoute } from 'astro';
import { escapeXml, resolveSiteUrl } from '../utils/siteUrl';

export const GET: APIRoute = async ({ url, request, locals }) => {
  const siteUrl = escapeXml(resolveSiteUrl(request, url, locals));
  const robots = `User-agent: *
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;

  return new Response(robots, {
    headers: {
      'Content-Type': 'text/plain',
      'Cache-Control': 'public, max-age=3600'
    },
  });
};
