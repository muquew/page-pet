import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

/**
 * Distribution tooling (docs/DISTRIBUTION.md): the SRI generator and
 * the independent asset-pack channel. Tested through their CLIs, the
 * same surface release tooling uses.
 */

const run = promisify(execFile);
const repoRoot = process.cwd();
const node = process.execPath;

async function runScript(
  script: string,
  args: string[],
): Promise<{ stdout: string; code: number }> {
  try {
    const { stdout } = await run(node, [join(repoRoot, 'scripts', script), ...args], {
      cwd: repoRoot,
    });
    return { stdout, code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; code?: number };
    return { stdout: e.stdout ?? '', code: e.code ?? 1 };
  }
}

describe('make-sri.mjs', () => {
  it('computes the sha384 SRI of a file byte-for-byte', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'page-pet-sri-'));
    try {
      const file = join(dir, 'artifact.js');
      const bytes = Buffer.from('console.log("page-pet");\n/* ünicode ✓ */\n', 'utf8');
      await writeFile(file, bytes);
      const { stdout, code } = await runScript('make-sri.mjs', ['--json', file]);
      expect(code).toBe(0);
      const [result] = JSON.parse(stdout) as Array<{ file: string; integrity: string }>;
      const expected =
        'sha384-' + createHash('sha384').update(bytes).digest('base64');
      expect(result.integrity).toBe(expected);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('hashes the built slim artifact identically to an independent computation', async () => {
    const artifact = join(repoRoot, 'dist/page-pet.slim.min.js');
    if (!existsSync(artifact)) return; // dist not built in this run; mechanism covered above
    const { stdout, code } = await runScript('make-sri.mjs', ['--json', artifact]);
    expect(code).toBe(0);
    const [result] = JSON.parse(stdout) as Array<{ file: string; integrity: string }>;
    const bytes = await readFile(artifact);
    expect(result.integrity).toBe(
      'sha384-' + createHash('sha384').update(bytes).digest('base64'),
    );
  });
});

describe('pack-pet.mjs', () => {
  async function withPackedPack(
    fn: (packedDir: string) => Promise<void>,
  ): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'page-pet-pack-'));
    try {
      const out = join(dir, 'out');
      const { stdout, code } = await runScript('pack-pet.mjs', [
        'pack',
        join(repoRoot, 'pets/default-cat'),
        '--out',
        out,
      ]);
      expect(code).toBe(0);
      expect(stdout).toContain('default-cat');
      await fn(join(out, 'default-cat'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it('packs default-cat with a manifest whose hashes round-trip', async () => {
    await withPackedPack(async (packedDir) => {
      const manifest = JSON.parse(
        await readFile(join(packedDir, 'pack-manifest.json'), 'utf8'),
      ) as {
        format: string;
        packId: string;
        files: Array<{ path: string; size: number; sha256: string }>;
      };
      expect(manifest.format).toBe('page-pet-pack/1');
      expect(manifest.packId).toBe('default-cat');
      expect(manifest.files.length).toBeGreaterThan(3);
      expect(manifest.files.map((f) => f.path)).toContain('pet.json');
      // Independent recomputation of one entry.
      const entry = manifest.files.find((f) => f.path === 'pet.json');
      const data = await readFile(join(packedDir, 'pet.json'));
      expect(entry?.size).toBe(data.length);
      expect(entry?.sha256).toBe(createHash('sha256').update(data).digest('hex'));
      // And the CLI verifier agrees.
      const verified = await runScript('pack-pet.mjs', ['verify', packedDir]);
      expect(verified.code).toBe(0);
      expect(verified.stdout).toContain('verified');
    });
  });

  it('verify fails on a tampered file', async () => {
    await withPackedPack(async (packedDir) => {
      const petJson = join(packedDir, 'pet.json');
      const original = await readFile(petJson, 'utf8');
      await writeFile(petJson, original.replace('Default Cat', 'Tampered Cat'));
      const { code } = await runScript('pack-pet.mjs', ['verify', packedDir]);
      expect(code).toBe(1);
    });
  });

  it('verify fails on a missing file and on an unlisted extra file', async () => {
    await withPackedPack(async (packedDir) => {
      const copyDir = join(packedDir, '..', 'copy');
      await cp(packedDir, copyDir, { recursive: true });
      await rm(join(copyDir, 'thumbnail.png'));
      expect((await runScript('pack-pet.mjs', ['verify', copyDir])).code).toBe(1);
      await cp(packedDir, join(packedDir, '..', 'copy2'), { recursive: true });
      await writeFile(join(packedDir, '..', 'copy2', 'stray.txt'), 'stray');
      expect(
        (await runScript('pack-pet.mjs', ['verify', join(packedDir, '..', 'copy2')])).code,
      ).toBe(1);
    });
  });
});
