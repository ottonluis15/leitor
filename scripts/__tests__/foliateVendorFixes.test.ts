import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const VENDOR_DIR = path.resolve(process.cwd(), 'vendor', 'foliate-js');

describe('foliate-js vendor fixes (Item 1)', () => {
  it('garante que paginator.js protege #locked com try...finally e valida #canGoToIndex', () => {
    const src = fs.readFileSync(path.join(VENDOR_DIR, 'paginator.js'), 'utf8');
    expect(src).toMatch(
      /async #turnPage[\s\S]*?try\s*\{[\s\S]*?#canGoToIndex\(nextIndex\)[\s\S]*?\}\s*finally\s*\{\s*this\.#locked = false/,
    );
    expect(src).toMatch(
      /async #goTo\(\{\s*index,\s*anchor,\s*select\s*\}\)\s*\{\s*if \(!this\.#canGoToIndex\(index\)\) return/,
    );
  });

  it('garante que mobi.js corrige MIME no KF8 e protege resolveHref/splitTOCHref', () => {
    const src = fs.readFileSync(path.join(VENDOR_DIR, 'mobi.js'), 'utf8');
    expect(src).not.toContain('new Blob([newData], { newType })');
    expect(src).toContain('new Blob([newData], { type: newType })');
    expect(src).toContain("typeof href === 'string' ? href.match(/filepos:(.*)/) : null");
  });

  it('garante que view.js protege m.type em goToTextStart', () => {
    const src = fs.readFileSync(path.join(VENDOR_DIR, 'view.js'), 'utf8');
    expect(src).toContain('Array.isArray(m.type)');
    expect(src).toContain("typeof m.type === 'string'");
    expect(src).toContain('sectionFraction: fraction');
  });

  it('garante que paginator.js não dispara snap em toque parado e possui deadzone', () => {
    const src = fs.readFileSync(path.join(VENDOR_DIR, 'paginator.js'), 'utf8');
    expect(src).toContain('if (this.scrolled || !didScroll || !state) return');
    expect(src).toContain('Math.hypot(totalDx, totalDy) < 10');
    expect(src).toContain('detail.sectionPages');
  });
});
