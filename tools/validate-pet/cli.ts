#!/usr/bin/env node
/**
 * page-pet-validate — standalone pet-pack validator CLI.
 *
 * Usage:
 *   pnpm validate-pet <pack-dir-or-url>
 *   node tools/validate-pet/cli.ts <pack-dir-or-url>
 *
 * Exit code 0 when the pack has no errors (warnings allowed), 1 when
 * it has errors, 2 on usage errors. See docs/WORKSHOP.md.
 */
import { resolve } from 'node:path';
import { dirSource, formatReport, urlSource, validatePack } from './validate.ts';

const target = process.argv[2];
if (!target || target === '-h' || target === '--help') {
  console.error('usage: page-pet-validate <pack-dir-or-url>');
  process.exit(target ? 0 : 2);
}

const source = /^https?:\/\//i.test(target) ? urlSource(target) : dirSource(resolve(target));
const report = await validatePack(source);
console.log(formatReport(report, source.label));
process.exit(report.ok ? 0 : 1);
