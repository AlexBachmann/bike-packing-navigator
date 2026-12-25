import {
  escapeHtml,
  getPoiIconConfig,
  filterPlaces,
  createPoiPopupHtml,
  createPoiMarkerElement,
  createRiderPopupHtml
} from './map-dom-elements.factory';
import { Place } from '../../data/models/waypoint.model';

describe('map-dom-elements.factory', () => {
  it('escapes HTML special characters safely', () => {
    expect(escapeHtml(`<script>alert("x")</script>'&`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&#39;&amp;'
    );
  });

  it('escapes all dynamic POI fields and blocks javascript: URLs in popup HTML', () => {
    const maliciousPlace: Place = {
      id: 'evil-1',
      name: `<img src=x onerror="alert(1)">`,
      category: `<b>custom</b>`,
      type: `cafe`,
      town: `<script>evil()</script>`,
      province_state: `MT"><svg onload=alert(2)>`,
      description: `<a href="evil">bad</a>`,
      is_in_town: true,
      location: { lat: 46.5, lon: -112.0 },
      distance_to_trail_km: 0.5,
      route_km: 100,
      route_mile: 62.1,
      google_maps_url: `javascript:alert(document.cookie)`
    };

    const config = getPoiIconConfig(maliciousPlace);
    const html = createPoiPopupHtml(maliciousPlace, config, 'miles');

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<svg onload=');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;custom&lt;/b&gt;');
    expect(html).toContain('&lt;a href=&quot;evil&quot;&gt;bad&lt;/a&gt;');
    expect(html).toContain('https://maps.google.com/?q=46.5%2C-112');
  });

  it('preserves valid https Google Maps URLs and filters places properly', () => {
    const place: Place = {
      id: 'w1',
      name: 'Elkford Grocery',
      category: 'grocery',
      type: 'supermarket',
      is_in_town: true,
      location: { lat: 50.0, lon: -114.9 },
      distance_to_trail_km: 0,
      route_km: 159.8,
      route_mile: 99.3,
      google_maps_url: 'https://maps.google.com/?cid=12345'
    };

    const html = createPoiPopupHtml(place, getPoiIconConfig(place), 'km');
    expect(html).toContain('href="https://maps.google.com/?cid=12345"');
    expect(html).toContain('KM 159.8');

    expect(filterPlaces([place], 'grocery').length).toBe(1);
    expect(filterPlaces([place], 'hotel').length).toBe(0);

    const el = createPoiMarkerElement(getPoiIconConfig(place));
    expect(el.className).toBe('poi-pin-icon');

    const riderHtml = createRiderPopupHtml(10, 1000, 'miles');
    expect(riderHtml).toContain('Mile 10.0');
    expect(riderHtml).toContain('3,281 ft');
  });

  it('renders closed business status, address, and water safety metadata safely escaped', () => {
    const water: Place = {
      id: 'wat-1',
      name: 'Bear Creek',
      category: 'water',
      type: 'stream',
      is_in_town: false,
      location: { lat: 45, lon: -112 },
      distance_to_trail_km: 0.05,
      route_km: 50,
      route_mile: 31,
      source_type: 'stream',
      reliability: 'seasonal',
      treatment_required: true,
      address: 'MM 31 <trail>'
    };
    const waterHtml = createPoiPopupHtml(water, getPoiIconConfig(water), 'miles');
    expect(waterHtml).toContain('stream');
    expect(waterHtml).toContain('seasonal');
    expect(waterHtml).toContain('Filter/boil required');
    expect(waterHtml).toContain('MM 31 &lt;trail&gt;');

    const closedShop: Place = {
      ...water,
      id: 'shop-1',
      category: 'bike_shop',
      business_status: 'CLOSED_TEMPORARILY'
    };
    const closedHtml = createPoiPopupHtml(closedShop, getPoiIconConfig(closedShop), 'miles');
    expect(closedHtml).toContain('Temporarily Closed');
  });
});
