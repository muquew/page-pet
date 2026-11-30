import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dirSource, formatReport, validatePack } from '../../tools/validate-pet/validate.ts';

// Vitest runs from the repo root; the jsdom environment rewrites
// import.meta.url to an http URL, so resolve fixtures from cwd.
const packDir = (name: string): string => join(process.cwd(), 'tests/fixtures/packs', name);
const repoPack = (name: string): string => join(process.cwd(), 'pets', name);

describe('validatePack (directory sources)', () => {
  it('accepts the minimal valid fixture pack', async () => {
    const report = await validatePack(dirSource(packDir('valid-minimal')));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('accepts the built-in default-cat pack', async () => {
    const report = await validatePack(dirSource(repoPack('default-cat')));
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('accepts the built-in vector and puppet packs', async () => {
    for (const name of ['vector-cat', 'puppet-cat']) {
      const report = await validatePack(dirSource(repoPack(name)));
      expect(report.errors).toEqual([]);
      expect(report.ok).toBe(true);
    }
  });

  it('reports a strip width that is not divisible by frameWidth', async () => {
    const report = await validatePack(dirSource(packDir('broken-strip-width')));
    expect(report.ok).toBe(false);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toContain('"idle"');
    expect(report.errors[0]).toContain('not divisible by frameWidth 16');
  });

  it("reports a missing required action with the engine's own message", async () => {
    const report = await validatePack(dirSource(packDir('broken-missing-action')));
    expect(report.ok).toBe(false);
    expect(report.errors[0]).toContain('missing required action "fall"');
  });

  it('reports a missing thumbnail', async () => {
    const report = await validatePack(dirSource(packDir('broken-no-thumbnail')));
    expect(report.ok).toBe(false);
    expect(report.errors.some((e) => e.includes('thumbnail.png is missing'))).toBe(true);
  });

  it('reports a missing pet.json', async () => {
    const report = await validatePack(dirSource(packDir('does-not-exist')));
    expect(report.ok).toBe(false);
    expect(report.errors).toContain('pet.json not found');
  });
});

describe('formatReport', () => {
  it('renders errors, warnings and the result line', async () => {
    const report = await validatePack(dirSource(packDir('broken-strip-width')));
    const text = formatReport(report, 'broken-strip-width');
    expect(text).toContain('page-pet pack validation: broken-strip-width');
    expect(text).toContain('ERROR: action "idle"');
    expect(text).toContain('result: FAILED (1 errors, 0 warnings)');
  });

  it('renders OK for a valid pack', async () => {
    const report = await validatePack(dirSource(packDir('valid-minimal')));
    const text = formatReport(report, 'valid-minimal');
    expect(text).toContain('result: OK');
  });
});
