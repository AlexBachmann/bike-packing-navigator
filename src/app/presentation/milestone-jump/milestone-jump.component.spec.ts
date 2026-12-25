import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MilestoneJumpComponent } from './milestone-jump.component';

describe('MilestoneJumpComponent', () => {
  it('formats milestone km using canonical KM_PER_MILE and emits jumpToMilestone', async () => {
    await TestBed.configureTestingModule({
      imports: [MilestoneJumpComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(MilestoneJumpComponent);
    const jumpSpy = vi.fn();
    fixture.componentInstance.jumpToMilestone.subscribe(jumpSpy);
    fixture.componentRef.setInput('unit', 'km');
    fixture.componentRef.setInput('milestones', [{ name: 'Alpha Pass', mile: 100 }]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('KM 161');
    const btn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    btn.click();
    expect(jumpSpy).toHaveBeenCalledWith(100);
  });

  it('displays milestone services, description, and distance_to_next_km', async () => {
    await TestBed.configureTestingModule({
      imports: [MilestoneJumpComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();

    const fixture = TestBed.createComponent(MilestoneJumpComponent);
    fixture.componentRef.setInput('unit', 'km');
    fixture.componentRef.setInput('milestones', [{
      name: 'Ovando, MT',
      mile: 530.2,
      description: 'Historic ranching town with cyclist bunkhouse.',
      services: ['Water', 'Grocery', 'Lodging'],
      distance_to_next_km: 48.5
    }]);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('48.5 km to next');
    expect(text).toContain('Historic ranching town with cyclist bunkhouse.');
    expect(text).toContain('Grocery');
    expect(text).toContain('Lodging');
  });
});
