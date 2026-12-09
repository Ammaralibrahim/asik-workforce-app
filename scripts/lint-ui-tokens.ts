import fs from 'node:fs';
import path from 'node:path';

const TARGET_DIRS = ['src/components', 'src/views', 'src/App.tsx'];
const ALLOW_HEX_FILES = new Set([
  'src/styles/tokens.css',
  'src/client/ui-prefs.ts',
]);

function collectFiles(entry: string): string[] {
  const full = path.resolve(process.cwd(), entry);
  if (!fs.existsSync(full)) return [];
  const stat = fs.statSync(full);
  if (stat.isFile()) return [entry];
  const results: string[] = [];
  for (const child of fs.readdirSync(full)) {
    const rel = path.join(entry, child);
    const cStat = fs.statSync(path.resolve(process.cwd(), rel));
    if (cStat.isDirectory()) results.push(...collectFiles(rel));
    else if (/\.(ts|tsx|css)$/.test(child)) results.push(rel);
  }
  return results;
}

export function runUiTokenLint(): { violations: { file: string; line: number; message: string }[] } {
  const files = TARGET_DIRS.flatMap(collectFiles);
  const violations: { file: string; line: number; message: string }[] = [];

  for (const rel of files) {
    const normalized = rel.replace(/\\/g, '/');
    const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const lines = content.split(/\r?\n/);

    lines.forEach((lineText, idx) => {
      const lineNo = idx + 1;

      // 1. No native <select> elements anywhere in components/views
      if (/<select\b/.test(lineText)) {
        violations.push({
          file: normalized,
          line: lineNo,
          message: 'ممنوع استخدام <select> الأصلي؛ استبدله بمكوّن Select أو Combobox',
        });
      }

      // 2. No hardcoded hex colors outside tokens.css / ui-prefs.ts
      if (!ALLOW_HEX_FILES.has(normalized) && /#[0-9a-fA-F]{3,8}\b/.test(lineText)) {
        // Ignore SVG url(#...) or CSS id anchors
        const stripped = lineText.replace(/url\(#[^)]+\)/g, '').replace(/href="#[^"]+"/g, '');
        if (/#[0-9a-fA-F]{3,8}\b/.test(stripped)) {
          violations.push({
            file: normalized,
            line: lineNo,
            message: `لون صلب غير مسموح خارج tokens.css: ${lineText.trim()}`,
          });
        }
      }

      // 3. No arbitrary z-[...] classes (must use token z-index vars)
      if (/\bz-\[\d+\]/.test(lineText)) {
        violations.push({
          file: normalized,
          line: lineNo,
          message: 'استخدم طبقات z-index الدلالية بدلاً من z-[...]',
        });
      }

      // 4. No legacy hardcoded Tailwind slate/amber/emerald/red palette classes inside src/components/ui/
      if (
        normalized.startsWith('src/components/ui/') &&
        /\b(?:bg|text|border)-(?:slate|amber|emerald|red|blue|gray)-\d{2,3}\b/.test(lineText)
      ) {
        violations.push({
          file: normalized,
          line: lineNo,
          message: `استخدم المتغيرات الدلالية (--surface/--text/--accent) بدلاً من ألوان Tailwind الثابتة: ${lineText.trim()}`,
        });
      }
    });
  }

  return { violations };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { violations } = runUiTokenLint();
  if (violations.length > 0) {
    console.error(`UI token lint failed with ${violations.length} violation(s):`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} — ${v.message}`);
    }
    process.exit(1);
  }
  console.log('UI token lint passed: zero <select>, zero hardcoded colors, zero invalid z-index.');
}
