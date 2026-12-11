import { describe, expect, test } from 'vitest';
import {
  activeRules,
  type BaselineDocument,
  type EffectiveBaseline,
  effectiveWeb,
  type LessonDocument,
  matchesUrl,
  mergeBaseline,
  normalizePattern,
  receiptStatus,
} from '../src/index.ts';

const base = (over: Partial<EffectiveBaseline> = {}): EffectiveBaseline => ({
  web: { blocked: [] },
  browser: { managed: false, incognito: 'allowed', devTools: 'allowed' },
  os: { standardUser: false, blockAppInstall: false, lockWallpaper: false, allowedApps: [], wallpaperImage: null },
  ...over,
});
const lesson = (mode: LessonDocument['web']['mode'], patterns: string[]): LessonDocument => ({
  schemaVersion: 1,
  web: { mode, patterns },
});

describe('url patterns', () => {
  test('normalizes and rejects url patterns', () => {
    expect(normalizePattern('HTTPS://Example.COM./Docs')).toBe('example.com/docs');
    expect(normalizePattern('*.Пример.рф')).toBe('*.xn--e1afmkfd.xn--p1ai');
    expect(normalizePattern('example.com:8080')).toBe('example.com');
    expect(normalizePattern('http://example.com/')).toBe('example.com');
    expect(normalizePattern('  example.com  ')).toBe('example.com');
    for (const bad of [
      'a b.com',
      'exa(mple).com',
      'javascript:alert(1)',
      'ftp://example.com',
      '*example.com',
      'ex.*.com',
      '*.',
      '',
      `${'a'.repeat(301)}.com`,
      'example.com/a b',
      'user@example.com',
      'example.com?q=1',
      'javascript:1',
      'data:1',
      'example.com:99999',
    ]) {
      expect(normalizePattern(bad), bad).toBeNull();
    }
  });

  test('wildcard matches the domain and its subdomains only', () => {
    expect(matchesUrl('*.example.com', new URL('https://a.example.com/x'), 'block')).toBe(true);
    expect(matchesUrl('*.example.com', new URL('https://example.com/'), 'block')).toBe(true);
    expect(matchesUrl('*.example.com', new URL('https://badexample.com/'), 'block')).toBe(false);
    expect(matchesUrl('example.com', new URL('https://a.example.com/'), 'block')).toBe(false);
  });

  test('path matching resists case, encoding and slash tricks', () => {
    expect(normalizePattern('example.com/a%20b')).toBeNull();
    expect(normalizePattern('Example.com/Docs')).toBe('example.com/docs');
    for (const url of [
      'https://example.com/DOCS/a',
      'https://example.com/%64ocs/a',
      'https://example.com//docs/a',
      'https://example.com/./docs/a',
      'https://example.com/x/../docs',
      'https://example.com/docs;x=1/a',
    ]) {
      for (const purpose of ['block', 'allow'] as const) {
        expect(matchesUrl('example.com/docs', new URL(url), purpose), `${purpose} ${url}`).toBe(true);
      }
    }
  });

  test('encoded separators fail closed: they widen blocks but never widen an allowlist', () => {
    for (const url of ['https://example.com/secret%2f..%2fdocs', 'https://example.com/secret%2F..%2Fdocs/a']) {
      expect(matchesUrl('example.com/docs', new URL(url), 'allow'), url).toBe(false);
      expect(matchesUrl('example.com/docs', new URL(url), 'block'), url).toBe(true);
    }
    expect(matchesUrl('example.com/admin', new URL('https://example.com/admin%2fx'), 'block')).toBe(true);
    expect(matchesUrl('example.com/docs', new URL('https://example.com/docs%3bx/a'), 'allow')).toBe(false);
    for (const url of ['https://example.com/DOCS/a', 'https://example.com/%64ocs/a', 'https://example.com//docs/a']) {
      expect(matchesUrl('example.com/docs', new URL(url), 'allow'), url).toBe(true);
    }
  });

  test('dot segments are rejected in patterns', () => {
    expect(normalizePattern('example.com/a/../b')).toBeNull();
    expect(normalizePattern('example.com/./a')).toBeNull();
    expect(normalizePattern('example.com/a.b/c')).toBe('example.com/a.b/c');
  });

  test('path prefix matches by segment prefix', () => {
    expect(matchesUrl('example.com/docs', new URL('https://example.com/docs/a'), 'block')).toBe(true);
    expect(matchesUrl('example.com/docs', new URL('https://example.com/doc'), 'block')).toBe(false);
    expect(matchesUrl('example.com', new URL('http://EXAMPLE.com./any'), 'block')).toBe(true);
  });
});

describe('layer merge', () => {
  test('stricter value wins across org and site', () => {
    const org: BaselineDocument = { schemaVersion: 1, browser: { managed: true, incognito: 'allowed' } };
    const site: BaselineDocument = { schemaVersion: 1, browser: { managed: false, incognito: 'disabled' } };
    const merged = mergeBaseline(org, site);
    expect(merged.browser).toEqual({ managed: true, incognito: 'disabled', devTools: 'allowed' });
  });

  test('blocked lists are unioned without duplicates', () => {
    const org: BaselineDocument = { schemaVersion: 1, web: { blocked: ['b.com', 'a.com'] } };
    const site: BaselineDocument = {
      schemaVersion: 1,
      web: { blocked: ['a.com', 'c.com'] },
      os: { lockWallpaper: true },
    };
    const merged = mergeBaseline(org, site);
    expect(merged.web.blocked).toEqual(['a.com', 'b.com', 'c.com']);
    expect(merged.os).toEqual({
      standardUser: false,
      blockAppInstall: false,
      lockWallpaper: true,
      allowedApps: [],
      wallpaperImage: null,
    });
  });

  test('allowed apps union by publisher+product case-insensitively, first name kept, sorted', () => {
    const tg = { name: 'Telegram', publisher: 'O=TELEGRAM FZ-LLC, L=DUBAI, C=AE', product: 'TELEGRAM DESKTOP' };
    const zoom = { name: 'Zoom', publisher: 'O=ZOOM VIDEO COMMUNICATIONS, INC., C=US', product: 'ZOOM' };
    const org: BaselineDocument = { schemaVersion: 1, os: { allowedApps: [zoom, tg] } };
    const site: BaselineDocument = {
      schemaVersion: 1,
      os: { allowedApps: [{ name: 'tg', publisher: tg.publisher.toLowerCase(), product: 'Telegram Desktop' }] },
    };
    expect(mergeBaseline(org, site).os.allowedApps).toEqual([tg, zoom]);
    expect(mergeBaseline(null, site).os.allowedApps).toHaveLength(1);
  });

  test('site image wins over the organisation image', () => {
    const img = (c: string) => ({ sha256: c.repeat(64), contentType: 'image/png' as const, size: 10 });
    const org: BaselineDocument = { schemaVersion: 1, os: { wallpaperImage: img('a') } };
    const site: BaselineDocument = { schemaVersion: 1, os: { wallpaperImage: img('b') } };
    expect(mergeBaseline(org, site).os.wallpaperImage).toEqual(img('b'));
    expect(mergeBaseline(org, null).os.wallpaperImage).toEqual(img('a'));
    // Sayt `null` yoki maydonsiz bo'lsa tashkilot rasmi qoladi.
    expect(mergeBaseline(org, { schemaVersion: 1, os: { wallpaperImage: null } }).os.wallpaperImage).toEqual(img('a'));
    expect(mergeBaseline(org, { schemaVersion: 1 }).os.wallpaperImage).toEqual(img('a'));
    expect(mergeBaseline(null, site).os.wallpaperImage).toEqual(img('b'));
  });

  test('no documents give defaults', () => {
    expect(mergeBaseline(null, null)).toEqual(base());
  });

  test('effectiveWeb keeps baseline blocks inside a lesson allowlist', () => {
    const b = base({ web: { blocked: ['bad.com'] } });
    expect(effectiveWeb(b, lesson('allowlist', ['bad.com', 'good.com']))).toEqual({
      block: ['bad.com'],
      allowOnly: ['bad.com', 'good.com'],
    });
  });

  test('lesson blocklist adds to baseline blocks', () => {
    const b = base({ web: { blocked: ['bad.com'] } });
    expect(effectiveWeb(b, lesson('blocklist', ['game.com', 'bad.com']))).toEqual({
      block: ['bad.com', 'game.com'],
      allowOnly: null,
    });
  });

  test('lesson off or absent leaves only the baseline', () => {
    const b = base({ web: { blocked: ['bad.com'] } });
    const only = { block: ['bad.com'], allowOnly: null };
    expect(effectiveWeb(b, lesson('off', ['x.com']))).toEqual(only);
    expect(effectiveWeb(b, null)).toEqual(only);
  });
});

describe('rules and receipt status', () => {
  test('web rules are expected from the helper', () => {
    expect(activeRules('baseline', base(), 'helper')).toEqual([]);
    expect(activeRules('baseline', base({ web: { blocked: ['a.com'] } }), 'helper')).toEqual(['web.blocked']);
    expect(activeRules('baseline', base({ web: { blocked: ['a.com'] } }), 'companion')).toEqual([]);
    expect(activeRules('lesson', lesson('allowlist', []), 'helper')).toEqual(['web.lesson']);
    expect(activeRules('lesson', lesson('off', []), 'helper')).toEqual([]);
    expect(activeRules('lesson', lesson('allowlist', []), 'companion')).toEqual([]);
  });

  test('helper answers for browser and os rules', () => {
    expect(activeRules('baseline', base(), 'helper')).toEqual([]);
    const managed = base({ browser: { managed: true, incognito: 'disabled', devTools: 'allowed' } });
    expect(activeRules('baseline', managed, 'helper')).toEqual([
      'browser.managed',
      'browser.onlyManaged',
      'browser.incognito',
    ]);
    const os = base({
      os: { standardUser: true, blockAppInstall: false, lockWallpaper: true, allowedApps: [], wallpaperImage: null },
    });
    expect(activeRules('baseline', os, 'helper')).toEqual(['os.standardUser', 'os.lockWallpaper']);
    expect(activeRules('baseline', managed, 'companion')).toEqual([]);
  });

  test('receipt status is applied, partial or failed', () => {
    expect(receiptStatus([], {})).toBe('applied');
    expect(receiptStatus(['web.blocked'], { 'web.blocked': { state: 'applied' } })).toBe('applied');
    expect(receiptStatus(['web.blocked'], { 'web.blocked': { state: 'failed' } })).toBe('failed');
    expect(receiptStatus(['web.blocked'], {})).toBe('failed');
    expect(
      receiptStatus(['browser.managed', 'os.standardUser'], {
        'browser.managed': { state: 'applied' },
        'os.standardUser': { state: 'unsupported' },
      }),
    ).toBe('partial');
  });
});
