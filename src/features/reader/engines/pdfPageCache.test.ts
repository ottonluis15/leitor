import { describe, expect, it } from 'vitest';
import { LruPageCache } from './pdfPageCache';

describe('LruPageCache', () => {
  it('promotes accessed entries and evicts the least recently used one', () => {
    const cache = new LruPageCache<string>(3);
    cache.set('p1', 'one');
    cache.set('p2', 'two');
    cache.set('p3', 'three');

    expect(cache.size).toBe(3);
    // Acessar p1 promove para mais recente; p2 passa a ser a mais antiga
    expect(cache.get('p1')).toBe('one');

    cache.set('p4', 'four');
    expect(cache.size).toBe(3);
    expect(cache.has('p2')).toBe(false);
    expect(cache.has('p1')).toBe(true);
    expect(cache.has('p3')).toBe(true);
    expect(cache.has('p4')).toBe(true);

    cache.clear();
    expect(cache.size).toBe(0);
  });
});
