// Builds notify/generated/cmp-pr-comment-teams.yml: one self-contained workflow file to copy into
// each repo's .github/workflows/. Inlines core.mjs + run-action.mjs into actions/github-script.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

const core = read('./core.mjs').replace(/^export /gm, '');
const run = read('./run-action.mjs');
const script = `${core}\n// ---- entry ----\n${run}`;

if (script.includes('__SCRIPT__')) throw new Error('script must not contain the placeholder');
const indented = script
  .split('\n')
  .map((line) => (line.length ? `            ${line}` : ''))
  .join('\n');

const yml = read('./workflow.template.yml').replace('__SCRIPT__', indented);
mkdirSync(new URL('./generated/', import.meta.url), { recursive: true });
const out = new URL('./generated/cmp-pr-comment-teams.yml', import.meta.url);
writeFileSync(out, yml);
console.log(`wrote ${out.pathname}`);
