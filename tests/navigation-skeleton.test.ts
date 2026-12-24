import { describe, expect, it } from 'vitest';
import { pathOf, routeKey, withoutBasePath } from '@/shared/ui/navigation-pending';
import { routeSkeleton } from '@/shared/ui/route-skeleton';

describe('routeSkeleton', () => {
  it('shapes each section of a project', () => {
    expect(routeSkeleton('/p/acme')).toEqual({ layout: 'chart', tabs: 0 });
    expect(routeSkeleton('/p/acme/delivery?tab=pulls')).toEqual({ layout: 'tiles', tabs: 3 });
    expect(routeSkeleton('/p/acme/delivery/workflow')).toEqual({ layout: 'form', tabs: 0 });
    expect(routeSkeleton('/p/acme/delivery/pull/r1/12/conflicts')).toEqual({ layout: 'detail', tabs: 0 });
    expect(routeSkeleton('/p/acme/costs')).toEqual({ layout: 'chart', tabs: 5 });
    expect(routeSkeleton('/p/acme/insights/')).toEqual({ layout: 'list', tabs: 4 });
    expect(routeSkeleton('/p/acme/dashboards/d1')).toEqual({ layout: 'cards', tabs: 0 });
    expect(routeSkeleton('/p/acme/incidents/7')).toEqual({ layout: 'detail', tabs: 0 });
    expect(routeSkeleton('/p/acme/reliability/slo/s1')).toEqual({ layout: 'chart', tabs: 0 });
  });

  it('keeps room for the tabs of a resource', () => {
    expect(routeSkeleton('/p/acme/resources')).toEqual({ layout: 'list', tabs: 0 });
    expect(routeSkeleton('/p/acme/resources/new')).toEqual({ layout: 'form', tabs: 0 });
    expect(routeSkeleton('/p/acme/resources/r1')).toEqual({ layout: 'chart', tabs: 5 });
    expect(routeSkeleton('/p/acme/resources/r1/logs?level=error')).toEqual({ layout: 'list', tabs: 5 });
    expect(routeSkeleton('/p/acme/resources/r1/edit')).toEqual({ layout: 'form', tabs: 5 });
    expect(routeSkeleton('/p/acme/resources/r1/costs')).toEqual({ layout: 'tiles', tabs: 5 });
  });

  it('shapes the help centers and one of them', () => {
    expect(routeSkeleton('/p/acme/help')).toEqual({ layout: 'cards', tabs: 0 });
    expect(routeSkeleton('/p/acme/help/c1?tab=design')).toEqual({ layout: 'form', tabs: 5 });
  });

  it('shapes an installation, the products and one release', () => {
    expect(routeSkeleton('/p/acme/onprem?tab=servers')).toEqual({ layout: 'tiles', tabs: 5 });
    expect(routeSkeleton('/products')).toEqual({ layout: 'cards', tabs: 0 });
    expect(routeSkeleton('/products/new')).toEqual({ layout: 'form', tabs: 0 });
    expect(routeSkeleton('/products/p1?tab=keys')).toEqual({ layout: 'list', tabs: 5 });
    expect(routeSkeleton('/products/p1/releases/r1')).toEqual({ layout: 'detail', tabs: 0 });
  });

  it('covers the console pages and falls back to tiles', () => {
    expect(routeSkeleton('/projects')).toEqual({ layout: 'cards', tabs: 0 });
    expect(routeSkeleton('/projects/new')).toEqual({ layout: 'form', tabs: 0 });
    expect(routeSkeleton('/settings?tab=people')).toEqual({ layout: 'form', tabs: 6 });
    expect(routeSkeleton('/')).toEqual({ layout: 'tiles', tabs: 0 });
  });
});

describe('navigation helpers', () => {
  it('compares routes regardless of parameter order, trailing slash and hash', () => {
    expect(routeKey('/p/acme/delivery?tab=pulls&state=all')).toBe(routeKey('/p/acme/delivery/?state=all&tab=pulls#top'));
    expect(routeKey('/p/acme/delivery')).not.toBe(routeKey('/p/acme/delivery?tab=pulls'));
    expect(routeKey('/')).toBe('/');
  });

  it('reads the path of a link and leaves paths alone without a base path', () => {
    expect(pathOf('/p/acme/resources/r1/logs?level=error')).toBe('/p/acme/resources/r1/logs');
    expect(withoutBasePath('/p/acme')).toBe('/p/acme');
  });
});
