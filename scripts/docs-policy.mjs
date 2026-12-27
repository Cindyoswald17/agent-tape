// Release notes/changelog and the historical upgrade guide are deliberately exempt.
export function checkLandingContract(file, content) {
  if (
    file === 'CHANGELOG.md' ||
    file.startsWith('docs/releases/') ||
    file === 'docs/upgrade-0.2.md'
  )
    return;
  const plain = content.replace(/[*`]/g, '');
  for (const paragraph of plain.split(/\n\s*\n/)) {
    if (
      /\b(?:published|current|latest)\b[^.\n]{0,100}\bv?0\.2\.0\b|\bv?0\.2\.0\b[^.\n]{0,60}\b(?:is|are)\s+(?:also\s+)?published\b/i.test(
        paragraph,
      )
    )
      throw new Error(
        `Stale published version in ${file}: distinguish historical releases from the current release and verified publication`,
      );
    if (
      /\b(?:there is no|no)\s+(?:crash[- ](?:recovery[- ]?)?\s*)?journal\b/i.test(paragraph) &&
      !/\brecord\(\)|\bin-memory\b/i.test(paragraph)
    )
      throw new Error(
        `Unqualified no-journal claim in ${file}: distinguish record() from recordFile()`,
      );
    if (
      /disk-backed replay[^.]*remains future work|New in the v0\.2\.0 source branch/i.test(
        paragraph,
      )
    )
      throw new Error(`Stale storage/source contract in ${file}`);
  }
}
