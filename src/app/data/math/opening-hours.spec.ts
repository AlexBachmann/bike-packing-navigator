import { evaluatePlaceOpenStatus } from './opening-hours';

describe('opening-hours', () => {
  const sampleHours = [
    'Monday: 11:30 AM – 10:00 PM',
    'Tuesday: Open 24 hours',
    'Wednesday: Closed',
    'Thursday: 8:00 AM - 12:00 PM, 2:00 PM - 6:00 PM',
    'Friday: 6:00 PM — 2:00 AM',
    'Saturday: 9:00 AM – 5:00 PM',
    'Sunday: Closed'
  ];

  it('prioritizes business_status CLOSED_TEMPORARILY and CLOSED_PERMANENTLY', () => {
    expect(
      evaluatePlaceOpenStatus({ business_status: 'CLOSED_TEMPORARILY', opening_hours: sampleHours }, new Date(2026, 5, 1, 13, 0)).status
    ).toBe('closed_temporarily');
    expect(
      evaluatePlaceOpenStatus({ business_status: 'CLOSED_PERMANENTLY' }, new Date(2026, 5, 1, 13, 0)).status
    ).toBe('closed_permanently');
  });

  it('evaluates open, closing_soon, closed, 24h, split-range, and overnight hours', () => {
    // 2026-06-01 is Monday
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 1, 14, 0)).status).toBe('open');
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 1, 21, 30)).status).toBe('closing_soon');
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 1, 9, 0)).status).toBe('closed');
    // Tuesday 24 hours
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 2, 3, 0)).label).toBe('Open 24 hours');
    // Wednesday closed -> opens Thu
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 3, 12, 0)).label).toContain('Thu');
    // Thursday multi-range gap
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 4, 13, 0)).status).toBe('closed');
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 4, 15, 0)).status).toBe('open');
    // Saturday 1:15 AM carried over from Friday 6:00 PM - 2:00 AM
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 6, 1, 15)).status).toBe('closing_soon');
    expect(evaluatePlaceOpenStatus({ opening_hours: sampleHours }, new Date(2026, 5, 6, 0, 30)).status).toBe('open');
  });

  it('returns unknown when no hours are present', () => {
    expect(evaluatePlaceOpenStatus({}, new Date(2026, 5, 1, 12, 0)).status).toBe('unknown');
  });
});
