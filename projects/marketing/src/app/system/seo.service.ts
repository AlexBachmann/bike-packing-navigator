import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { SeoConfig, SITE_CONFIG } from '../data';

const MANAGED_JSON_LD_ATTR = 'data-seo-managed';

@Injectable({
  providedIn: 'root',
})
export class SeoService {
  private readonly titleService = inject(Title);
  private readonly metaService = inject(Meta);
  private readonly document = inject(DOCUMENT);

  setMeta(config: SeoConfig): void {
    const fullTitle = `${config.title} | ${SITE_CONFIG.brandName}`;
    this.titleService.setTitle(fullTitle);

    const fullUrl = this.resolveUrl(config.urlPath);
    const imageUrl = config.imageUrl || SITE_CONFIG.defaultImageUrl;
    const imageAlt = config.imageAlt || SITE_CONFIG.defaultImageAlt;

    this.metaService.updateTag({ name: 'description', content: config.description });
    if (config.keywords) {
      this.metaService.updateTag({ name: 'keywords', content: config.keywords });
    } else {
      this.metaService.removeTag('name="keywords"');
    }

    // OpenGraph
    this.metaService.updateTag({ property: 'og:site_name', content: SITE_CONFIG.brandName });
    this.metaService.updateTag({ property: 'og:title', content: fullTitle });
    this.metaService.updateTag({ property: 'og:description', content: config.description });
    this.metaService.updateTag({ property: 'og:url', content: fullUrl });
    this.metaService.updateTag({ property: 'og:image', content: imageUrl });
    this.metaService.updateTag({ property: 'og:image:alt', content: imageAlt });
    this.metaService.updateTag({ property: 'og:type', content: 'website' });

    // Twitter
    this.metaService.updateTag({ name: 'twitter:card', content: 'summary_large_image' });
    this.metaService.updateTag({ name: 'twitter:title', content: fullTitle });
    this.metaService.updateTag({ name: 'twitter:description', content: config.description });
    this.metaService.updateTag({ name: 'twitter:url', content: fullUrl });
    this.metaService.updateTag({ name: 'twitter:image', content: imageUrl });
    this.metaService.updateTag({ name: 'twitter:image:alt', content: imageAlt });

    // Canonical & structured data (SSR-safe via DOCUMENT token)
    this.setCanonicalUrl(fullUrl);
    this.setStructuredData(config.schema);
  }

  resolveUrl(urlPath?: string): string {
    if (!urlPath) {
      return SITE_CONFIG.baseUrl;
    }
    const cleanPath = urlPath.replace(/^\/+/, '');
    return cleanPath ? `${SITE_CONFIG.baseUrl}${cleanPath}` : SITE_CONFIG.baseUrl;
  }

  private setCanonicalUrl(url: string): void {
    const head = this.document?.head;
    if (!head) {
      return;
    }
    let link = head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!link) {
      link = this.document.createElement('link');
      link.setAttribute('rel', 'canonical');
      head.appendChild(link);
    }
    link.setAttribute('href', url);
  }

  private setStructuredData(schema?: Readonly<Record<string, unknown>>): void {
    const head = this.document?.head;
    if (!head) {
      return;
    }
    const existing = head.querySelector(`script[${MANAGED_JSON_LD_ATTR}="true"]`);
    if (!schema) {
      existing?.remove();
      return;
    }
    const script =
      (existing as HTMLScriptElement | null) ?? this.document.createElement('script');
    script.setAttribute('type', 'application/ld+json');
    script.setAttribute(MANAGED_JSON_LD_ATTR, 'true');
    script.textContent = JSON.stringify(schema);
    if (!existing) {
      head.appendChild(script);
    }
  }
}
