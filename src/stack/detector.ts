import thirdPartyWeb from 'third-party-web';
const { getEntity } = thirdPartyWeb;
import type { StackDetection } from '../core/types.ts';

export function identifyThirdParty(url: string): string | undefined {
  if (!url || url.startsWith('data:') || url.startsWith('blob:')) return undefined;
  try {
    const ent = getEntity(url);
    return ent?.name;
  } catch {
    return undefined;
  }
}

export function detectStack(opts: {
  headers: Record<string, string>;
  htmlSnippet: string;
  clientSignals: Record<string, any>;
  resourceUrls: string[];
}): StackDetection[] {
  const { headers, htmlSnippet, clientSignals = {}, resourceUrls } = opts;
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = String(v || '');
  const html = (htmlSnippet || '').toLowerCase();
  const urls = resourceUrls.join(' ').toLowerCase();
  const out: StackDetection[] = [];

  const add = (name: string, category: StackDetection['category'], confidence: number, evidence: string) => {
    const existing = out.find((s) => s.name === name);
    if (existing) {
      existing.confidence = Math.min(100, Math.max(existing.confidence, confidence));
      if (!existing.evidence.includes(evidence)) existing.evidence.push(evidence);
    } else {
      out.push({ name, category, confidence, evidence: [evidence] });
    }
  };

  // CDN / WAF / Hospedagem
  if (h['cf-ray'] || h['server']?.includes('cloudflare')) add('Cloudflare', 'CDN', 95, `Header cf-ray / server=${h['server'] || ''}`);
  if (h['x-amz-cf-id'] || h['via']?.includes('CloudFront')) add('AWS CloudFront', 'CDN', 95, 'Header x-amz-cf-id / CloudFront');
  if (h['x-akamai-transformed'] || h['server']?.includes('AkamaiGHost')) add('Akamai', 'CDN', 90, 'Header Akamai');
  if (h['x-fastly-request-id'] || h['via']?.includes('varnish')) add('Fastly / Varnish', 'CDN', 85, 'Header Fastly / Varnish');
  if (h['x-vercel-id'] || h['server']?.includes('Vercel')) add('Vercel', 'Hospedagem', 95, 'Header x-vercel-id');
  if (h['x-nf-request-id']) add('Netlify', 'Hospedagem', 95, 'Header x-nf-request-id');

  // Servidores
  if (h['server']?.includes('nginx')) add('Nginx', 'Servidor', 90, `server=${h['server']}`);
  if (h['server']?.includes('apache')) add('Apache', 'Servidor', 90, `server=${h['server']}`);
  if (h['server']?.includes('litespeed')) add('LiteSpeed', 'Servidor', 90, `server=${h['server']}`);

  // CMS / E-commerce
  const gen = String(clientSignals.metaGenerator || '');
  if (clientSignals.hasWordPress || gen.toLowerCase().includes('wordpress') || html.includes('wp-content')) {
    add('WordPress', 'CMS', 95, gen ? `meta generator: ${gen}` : 'wp-content / wp-includes');
  }
  if (clientSignals.hasWooCommerce || html.includes('woocommerce')) add('WooCommerce', 'E-commerce', 95, 'Classes/assets WooCommerce');
  if (clientSignals.hasElementor || html.includes('elementor')) add('Elementor', 'CMS', 90, 'Assets/classes elementor-*');
  if (clientSignals.hasVtex || h['x-vtex-cache-status'] || urls.includes('vteximg') || urls.includes('vtexassets')) {
    add(urls.includes('vtexassets') || h['x-vtex-io'] ? 'VTEX IO' : 'VTEX', 'E-commerce', 95, 'Globais/assets/headers VTEX');
  }
  if (clientSignals.hasShopify || h['x-shopify-stage'] || urls.includes('cdn.shopify.com')) add('Shopify', 'E-commerce', 95, 'window.Shopify / cdn.shopify.com');
  if (clientSignals.hasMagento || html.includes('x-magento-init')) add('Magento / Adobe Commerce', 'E-commerce', 90, 'x-magento-init');
  if (html.includes('nuvemshop') || urls.includes('mitiendanube')) add('Nuvemshop', 'E-commerce', 90, 'Assets Nuvemshop');
  if (gen.toLowerCase().includes('webflow') || html.includes('webflow')) add('Webflow', 'CMS', 90, 'Assinatura Webflow');

  // Frameworks Frontend
  if (clientSignals.hasNextData || html.includes('__next_data__') || h['x-powered-by']?.includes('Next.js')) add('Next.js', 'Framework', 95, '__NEXT_DATA__ / x-powered-by');
  if (clientSignals.hasNuxt || html.includes('__nuxt')) add('Nuxt', 'Framework', 95, '__NUXT__');
  if (clientSignals.hasReact) add('React', 'Framework', 85, 'Hooks/raízes React no DOM');
  if (clientSignals.hasVue) add('Vue.js', 'Framework', 85, '__VUE__ / data-v-app');
  if (clientSignals.hasJquery) add('jQuery', 'Biblioteca', 85, 'window.jQuery');

  // CMP / Tag Manager / Terceiros
  if (clientSignals.hasGtm || urls.includes('googletagmanager.com')) add('Google Tag Manager', 'Tag Manager', 95, 'googletagmanager.com');
  if (clientSignals.hasOneTrust || urls.includes('onetrust')) add('OneTrust', 'Consentimento', 95, 'OneTrust SDK');
  if (clientSignals.hasCookiebot || urls.includes('cookiebot')) add('Cookiebot', 'Consentimento', 95, 'Cookiebot SDK');
  if (clientSignals.hasAdopt || urls.includes('goadopt.io')) add('AdOpt (LGPD)', 'Consentimento', 95, 'goadopt.io');

  return out.sort((a, b) => b.confidence - a.confidence);
}
