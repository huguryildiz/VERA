#!/usr/bin/env node
// Fails when docs/*.md point at something that no longer exists in the repo.
// Checks: relative links and #anchors, backticked repo paths, `npm run <x>`
// scripts, and backticked code identifiers (RPCs, tables, env vars, hooks).

import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';

const root = resolve(dirname(new URL(import.meta.url).pathname), '..');

// Docs to check: every Markdown file under docs/.
const docs = execSync('git ls-files -co --exclude-standard docs', { cwd: root, encoding: 'utf8' })
  .split('\n').filter((f) => f.endsWith('.md') && existsSync(join(root, f)));

// Corpus of non-doc text files, used to confirm identifiers still exist in code.
const textExt = /\.(js|jsx|mjs|cjs|ts|tsx|sql|json|toml|yml|yaml|css|html|sh|example)$/;
const corpusFiles = execSync('git ls-files -co --exclude-standard', { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && !(f.startsWith('docs/') && f.endsWith('.md')) && !f.startsWith('node_modules/'))
  .filter((f) => textExt.test(f) || /(^|\/)\.env[^/]*\.example$/.test(f))
  .filter((f) => existsSync(join(root, f)));
const corpus = corpusFiles.map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
// Whole-word tokens of the corpus, so a truncated name does not match a longer one.
const corpusWords = new Set(corpus.match(/[A-Za-z_][A-Za-z0-9_]*/g));

// Base names of every tracked file, for bare file names such as `vite.config.js`.
const allFiles = execSync('git ls-files -co --exclude-standard', { cwd: root, encoding: 'utf8' })
  .split('\n').filter((f) => f && existsSync(join(root, f)));
const baseNames = new Set(allFiles.map((f) => f.split('/').pop()));

// npm scripts declared in package.json.
const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {};

// GitHub-style heading slug (lowercase, drop punctuation, spaces to hyphens).
const slug = (h) => h.trim().toLowerCase()
  .replace(/[^\p{L}\p{N} _-]/gu, '')
  .replace(/ /g, '-');

// Collect the anchors a Markdown file defines, with GitHub's -1, -2 suffixes for repeats.
const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const seen = new Map();
  const set = new Set();
  let inFence = false;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (!m) continue;
    const base = slug(m[1]);
    const n = seen.get(base) ?? 0;
    set.add(n ? `${base}-${n}` : base);
    seen.set(base, n + 1);
  }
  anchorCache.set(file, set);
  return set;
}

// Names that live outside this repo (Postgres, JS built-ins, Supabase MCP tools).
const EXTERNAL = new Set([
  'WeakMap', 'permission_denied', 'insufficient_privilege', 'set_eq', 'get_project',
  'list_migrations', 'get_logs', 'execute_sql', 'apply_migration', 'deploy_edge_function',
  'list_edge_functions', 'generate_typescript_types', 'get_advisors',
]);

// Tokens that look like identifiers but are plain words or literals.
const isIdentifier = (t) =>
  /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(t) ||          // snake_case: tables, RPCs, columns
  /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(t) ||          // SCREAMING_CASE: env vars, constants
  /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(t) ||              // camelCase: hooks, helpers
  /^[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*$/.test(t);        // PascalCase: components

// Bare file name with a code or config extension, e.g. `playwright.config.ts`.
const bareFile = /^[\w.-]+\.(js|jsx|mjs|cjs|ts|tsx|json|ya?ml|toml|sql|sh|html|css)$/;

// Schema-qualified name, e.g. `public.rpc_admin_publish_period`: check the last part.
const qualified = /^[a-z_]+\.([A-Za-z_][A-Za-z0-9_]*)$/;

// Backticked text that names a repo path.
const pathRoots = /^(src|sql|supabase|scripts|e2e|docs|public|\.github|\.claude)\//;

const errors = [];
for (const doc of docs) {
  const abs = join(root, doc);
  const text = readFileSync(abs, 'utf8');
  const lines = text.split('\n');
  let inFence = false;
  // Decision records are immutable history: only their links are checked.
  let inHistory = false;

  lines.forEach((line, i) => {
    const where = `${doc}:${i + 1}`;
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
    if (/^## Appendix A\. Decision records/.test(line)) inHistory = true;

    // `npm run <script>` anywhere outside history, including code blocks.
    if (!inHistory) {
      for (const m of line.matchAll(/npm run ([\w:.-]+)/g)) {
        if (!scripts[m[1]]) errors.push(`${where}  npm script not in package.json: ${m[1]}`);
      }
    }
    if (inFence) return;

    // Markdown links and images with a relative target.
    for (const m of line.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [p, anchor] = target.split('#');
      const file = p ? resolve(dirname(abs), decodeURI(p)) : abs;
      if (!existsSync(file)) { errors.push(`${where}  broken link: ${target}`); continue; }
      if (anchor && file.endsWith('.md') && !anchorsOf(file).has(anchor)) {
        errors.push(`${where}  missing anchor: ${target}`);
      }
    }

    // Inline code spans: repo paths and code identifiers.
    if (inHistory) return;
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const tok = m[1].trim();
      if (pathRoots.test(tok) && !/[*{}<>\s]/.test(tok)) {
        const p = tok.replace(/[:#].*$/, '');
        if (!existsSync(join(root, p))) errors.push(`${where}  path not found: ${tok}`);
      } else if (bareFile.test(tok)) {
        if (!baseNames.has(tok)) errors.push(`${where}  file not found: ${tok}`);
      } else {
        // A qualified name is checked by its last part; a call like `fn()` by its name.
        const q = tok.match(qualified);
        const name = (q ? q[1] : tok).replace(/\(\)$/, '');
        if (isIdentifier(name) && !EXTERNAL.has(name) && !corpusWords.has(name)) {
          errors.push(`${where}  identifier not found in code: ${tok}`);
        }
      }
    }
  });
}

if (errors.length) {
  console.error(`check:docs found ${errors.length} problem(s):\n`);
  for (const e of errors) console.error('  ' + e);
  console.error('\nUpdate the doc to match the code, or remove the stale reference.');
  process.exit(1);
}
console.log(`check:docs OK (${docs.length} file(s))`);
