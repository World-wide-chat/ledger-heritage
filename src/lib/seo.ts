export interface PageSeoOptions {
  title: string;
  description: string;
  canonicalPath?: string;
  indexable: boolean;
  ogType?: 'website' | 'article';
  jsonLd?: Record<string, unknown> | null;
}

const DEFAULT_TITLE = 'Heritage Ledger — Family History & Public Archives';
const DEFAULT_DESCRIPTION =
  'Explore public historical record collections, archive repositories, and sourced citations with privacy-first living-person protection.';

function setMetaByName(name: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setMetaByProperty(property: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector(`meta[property="${property}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('property', property);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(url: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', url);
}

function setDynamicJsonLd(data: Record<string, unknown> | null | undefined): void {
  if (typeof document === 'undefined') return;
  const id = 'hl-dynamic-jsonld';
  const existing = document.getElementById(id);
  if (!data) {
    if (existing) existing.remove();
    return;
  }
  const script = existing || document.createElement('script');
  script.id = id;
  script.setAttribute('type', 'application/ld+json');
  // Escape '<' so untrusted strings can never terminate the script element
  script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
  if (!existing) document.head.appendChild(script);
}

/**
 * Update document title, meta description, OpenGraph/Twitter cards, canonical URL,
 * robots indexing directive, and optional Schema.org JSON-LD.
 */
export function applyPageSeo(options: PageSeoOptions): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const title = (options.title || DEFAULT_TITLE).trim();
  const description = (options.description || DEFAULT_DESCRIPTION).trim().slice(0, 165);
  const canonicalUrl =
    window.location.origin + (options.canonicalPath ?? window.location.pathname);

  document.title = title;
  setMetaByName('description', description);
  setMetaByName('robots', options.indexable ? 'index, follow' : 'noindex, nofollow');
  setMetaByProperty('og:type', options.ogType || 'website');
  setMetaByProperty('og:title', title);
  setMetaByProperty('og:description', description);
  setMetaByProperty('og:url', canonicalUrl);
  setMetaByName('twitter:title', title);
  setMetaByName('twitter:description', description);
  setCanonical(canonicalUrl);
  setDynamicJsonLd(options.indexable ? options.jsonLd : null);
}
