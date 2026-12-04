import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const source = new URL('../agent/skills/itemtrace-t4-matching/', import.meta.url);
const target = new URL('../supabase/functions/itemtrace-agent/t4-skill/', import.meta.url);
await mkdir(target, { recursive:true });
await copyFile(new URL('SKILL.md', source), new URL('SKILL.md', target));
await copyFile(new URL('references/scoring-rules.json', source), new URL('scoring-rules.json', target));
const skillText = await readFile(new URL('SKILL.md', source), 'utf8');
const rulesText = await readFile(new URL('references/scoring-rules.json', source), 'utf8');
await writeFile(new URL('bundled.mjs', target),
  `// Generated from agent/skills/itemtrace-t4-matching by scripts/sync-t4-skill.mjs.\n` +
  `export const skillText = ${JSON.stringify(skillText)};\n` +
  `export const rulesText = ${JSON.stringify(rulesText)};\n`);
console.log('T4 skill copied and embedded into the Edge Function bundle.');
