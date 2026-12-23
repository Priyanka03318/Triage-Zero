export function extractSingleStatement(draft) {
  if (typeof draft !== 'string') return null;
  const sections = draft.split('```', 4);
  if (sections.length !== 1 && sections.length !== 3) return null;
  const inline = sections.length === 1 ? [...draft.matchAll(/`([^`\r\n]+)`/g)] : [];
  const code = sections.length === 3 ? sections[1].replace(/^java\b/i, '') :
    (inline.length === 1 ? inline[0][1] : draft);
  const lines = code.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('//'));
  return lines.length === 1 ? lines[0] : null;
}
