import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SITE_CONFIG } from '../data';
import { SeoService } from '../system';
import { HomeViewModel } from './home.viewmodel';

describe('HomeViewModel', () => {
  let vm: HomeViewModel;
  let seoService: SeoService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [HomeViewModel, SeoService],
    });
    seoService = TestBed.inject(SeoService);
    vi.spyOn(seoService, 'setMeta');
    vm = TestBed.inject(HomeViewModel);
  });

  it('should expose datasets and initial view state', () => {
    expect(vm.showcaseViews.length).toBe(5);
    expect(vm.pillars.length).toBe(7);
    expect(vm.comparisonRows.length).toBe(8);
    expect(vm.activeShowcaseIndex()).toBe(0);
    expect(vm.activeShowcaseView().id).toBe('cockpit');
    expect(vm.showcaseDevice()).toBe('desktop');
  });

  it('should ignore out-of-range showcase tab indices', () => {
    vm.selectShowcaseTab(2);
    expect(vm.activeShowcaseIndex()).toBe(2);
    expect(vm.activeShowcaseView().id).toBe('resupply');

    vm.selectShowcaseTab(-1);
    expect(vm.activeShowcaseIndex()).toBe(2);

    vm.selectShowcaseTab(99);
    expect(vm.activeShowcaseIndex()).toBe(2);
  });

  it('should update device viewport mode', () => {
    vm.setShowcaseDevice('mobile');
    expect(vm.showcaseDevice()).toBe('mobile');
    vm.setShowcaseDevice('desktop');
    expect(vm.showcaseDevice()).toBe('desktop');
  });

  it('should delegate home SEO metadata to SeoService', () => {
    vm.applySeo();
    expect(seoService.setMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'The Autonomous Backcountry Copilot & Route Atlas',
        urlPath: '',
        keywords: SITE_CONFIG.homeKeywords,
      }),
    );
  });

  it('should wrap hero slider navigation across all 4 slides', () => {
    expect(vm.heroSlides.length).toBe(4);
    expect(vm.activeHeroIndex()).toBe(0);
    vm.prevHeroSlide();
    expect(vm.activeHeroIndex()).toBe(3);
    vm.nextHeroSlide();
    expect(vm.activeHeroIndex()).toBe(0);
    vm.selectHeroSlide(2);
    expect(vm.activeHeroSlide().id).toBe('eta-physics');
  });
});
