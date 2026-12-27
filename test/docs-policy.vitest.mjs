import { it, expect } from 'vitest';
import { checkLandingContract } from '../scripts/docs-policy.mjs';
it('rejects stale landing release claims and unqualified journal denials', () => {
  for (const text of [
    'The published CLI is v0.2.0.',
    'The commands ship in the published **v0.2.0** packages.',
    'Version 0.2.0 is also published.',
    'There is no crash-recovery journal.',
    'No journal exists.',
    'A disk-backed replay session remains future work.',
  ])
    expect(() => checkLandingContract('README.md', text)).toThrow();
});
it('allows scoped recording limits and historical release evidence', () => {
  expect(() =>
    checkLandingContract(
      'README.md',
      'Published v0.3.0: in-memory record() has no journal; recordFile() journals completed calls.',
    ),
  ).not.toThrow();
  expect(() =>
    checkLandingContract('docs/releases/v0.2.0.md', 'Published v0.2.0. There is no crash journal.'),
  ).not.toThrow();
});
