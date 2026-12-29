/**
 * Cache LRU em memória para canvases/snapshots de páginas renderizadas do PDF,
 * com callback `onEvict` para liberar imediatamente memória GPU/backing store.
 */
export class LruPageCache<T> {
  private readonly map = new Map<string, T>();
  private maxEntries: number;
  private readonly onEvict?: (value: T, key: string) => void;

  constructor(maxEntries = 3, onEvict?: (value: T, key: string) => void) {
    this.maxEntries = Math.max(1, maxEntries);
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  setMaxEntries(maxEntries: number): void {
    this.maxEntries = Math.max(1, maxEntries);
    this.trim();
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key);
      this.map.delete(key);
      if (prev !== undefined && prev !== value) {
        this.onEvict?.(prev, key);
      }
    }
    this.map.set(key, value);
    this.trim();
  }

  delete(key: string): void {
    const prev = this.map.get(key);
    if (prev !== undefined) {
      this.map.delete(key);
      this.onEvict?.(prev, key);
    }
  }

  private trim(): void {
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldestVal !== undefined) {
        this.onEvict?.(oldestVal, oldestKey);
      }
    }
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, val] of this.map.entries()) {
        this.onEvict(val, key);
      }
    }
    this.map.clear();
  }
}
