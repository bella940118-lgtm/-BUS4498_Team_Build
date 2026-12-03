import { copyFile, mkdir } from 'node:fs/promises';

const source = new URL('../agent/skills/itemtrace-t4-matching/', import.meta.url);
const target = new URL('../supabase/functions/itemtrace-agent/t4-skill/', import.meta.url);
await mkdir(target, { recursive:true });
await copyFile(new URL('SKILL.md', source), new URL('SKILL.md', target));
await copyFile(new URL('references/scoring-rules.json', source), new URL('scoring-rules.json', target));
console.log('T4 skill copied into the Edge Function bundle.');
