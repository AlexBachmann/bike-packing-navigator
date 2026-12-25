import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import {
  FOOTER_CARTOGRAPHY_LINKS,
  FOOTER_TRAIL_LINKS,
  HEADER_NAV_LINKS,
  MOBILE_NAV_LINKS,
  SITE_CONFIG,
} from '../data';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  readonly title = SITE_CONFIG.brandName;
  readonly pwaUrl = SITE_CONFIG.pwaUrl;
  readonly githubUrl = SITE_CONFIG.githubUrl;
  readonly headerNavLinks = HEADER_NAV_LINKS;
  readonly mobileNavLinks = MOBILE_NAV_LINKS;
  readonly footerTrailLinks = FOOTER_TRAIL_LINKS;
  readonly footerCartographyLinks = FOOTER_CARTOGRAPHY_LINKS;
  readonly mobileMenuOpen = signal(false);

  toggleMobileMenu(): void {
    this.mobileMenuOpen.update((val) => !val);
  }

  closeMobileMenu(): void {
    this.mobileMenuOpen.set(false);
  }
}
