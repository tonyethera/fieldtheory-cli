import fs from 'node:fs';
import { Command } from 'commander';
import { openDb, saveDb } from '../db.js';
import { buildIndex } from '../bookmarks-db.js';
import { twitterBookmarksIndexPath } from '../paths.js';

export type ClassifyExportType = 'categories' | 'domains' | 'both';

export interface ExportedBookmarkItem {
  id: string;
  authorHandle: string | null;
  text: string;
  links: string | null;
  articleTitle: string | null;
  articleText: string | null;
  articleSite: string | null;
  quotedText: string | null;
  categories: string | null;
  primaryCategory: string | null;
  domains: string | null;
  primaryDomain: string | null;
}

export interface AgentClassifyExportResult {
  type: ClassifyExportType;
  totalRemaining: number;
  count: number;
  items: ExportedBookmarkItem[];
}

export interface AgentClassificationInput {
  id: string;
  categories?: string[];
  primaryCategory?: string;
  domains?: string[];
  primaryDomain?: string;
  primary?: string;
}

export interface AgentClassifyApplyResult {
  updatedCategories: number;
  updatedDomains: number;
  skipped: number;
  remainingCategories: number;
  remainingDomains: number;
}

export interface AgentClassifyStatusResult {
  total: number;
  categoriesDone: number;
  categoriesRemaining: number;
  domainsDone: number;
  domainsRemaining: number;
}

function sanitizeText(text: string, maxLen = 300): string {
  return text
    .replace(/ignore\s+(previous|above|all)\s+instructions?/gi, '[filtered]')
    .replace(/you\s+are\s+now\s+/gi, '[filtered]')
    .replace(/system\s*:\s*/gi, '[filtered]')
    .replace(/<\/?tweet_text>/gi, '')
    .slice(0, maxLen);
}

function extractQuotedText(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as { text?: unknown; authorHandle?: unknown };
    if (typeof parsed?.text === 'string' && parsed.text.trim()) {
      const prefix = typeof parsed.authorHandle === 'string' && parsed.authorHandle ? `@${parsed.authorHandle}: ` : '';
      return sanitizeText(`${prefix}${parsed.text}`, 300);
    }
  } catch {
    /* ignore malformed quoted json */
  }
  return null;
}

function normalizeSlugs(values?: string[]): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const slug = raw.trim().toLowerCase();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

async function openBookmarksDb(customDbPath?: string) {
  const dbPath = customDbPath ?? twitterBookmarksIndexPath();
  if (!customDbPath && !fs.existsSync(dbPath)) {
    await buildIndex();
  }
  const db = await openDb(dbPath);
  for (const col of [
    'domains TEXT',
    'primary_domain TEXT',
    'article_title TEXT',
    'article_text TEXT',
    'article_site TEXT',
    'quoted_tweet_json TEXT',
  ]) {
    try { db.run(`ALTER TABLE bookmarks ADD COLUMN ${col}`); } catch { /* already exists */ }
  }
  return { db, dbPath };
}

function countQuery(db: Awaited<ReturnType<typeof openDb>>, sql: string): number {
  const res = db.exec(sql);
  if (!res.length || !res[0].values.length) return 0;
  return Number(res[0].values[0][0] ?? 0);
}

export async function getAgentClassifyStatus(options?: { dbPath?: string }): Promise<AgentClassifyStatusResult> {
  const { db } = await openBookmarksDb(options?.dbPath);
  try {
    const total = countQuery(db, 'SELECT COUNT(*) FROM bookmarks');
    const categoriesRemaining = countQuery(
      db,
      `SELECT COUNT(*) FROM bookmarks WHERE primary_category = 'unclassified' OR primary_category IS NULL`,
    );
    const domainsRemaining = countQuery(
      db,
      `SELECT COUNT(*) FROM bookmarks WHERE primary_domain IS NULL`,
    );
    return {
      total,
      categoriesDone: total - categoriesRemaining,
      categoriesRemaining,
      domainsDone: total - domainsRemaining,
      domainsRemaining,
    };
  } finally {
    db.close();
  }
}

export async function exportUnclassifiedBookmarks(options: {
  type?: ClassifyExportType;
  limit?: number;
  all?: boolean;
  includeUnknown?: boolean;
  dbPath?: string;
}): Promise<AgentClassifyExportResult> {
  const type: ClassifyExportType = options.type ?? 'both';
  const { db } = await openBookmarksDb(options.dbPath);

  try {
    let where = '1=1';
    if (!options.all) {
      const catClause = options.includeUnknown
        ? `(primary_category IN ('unclassified', 'uncategorized', 'unknown') OR primary_category IS NULL)`
        : `(primary_category = 'unclassified' OR primary_category IS NULL)`;
      const domClause = options.includeUnknown
        ? `(primary_domain IN ('unknown', 'uncategorized') OR primary_domain IS NULL)`
        : `(primary_domain IS NULL)`;

      if (type === 'categories') {
        where = catClause;
      } else if (type === 'domains') {
        where = domClause;
      } else {
        where = `(${catClause} OR ${domClause})`;
      }
    }

    const totalRemaining = countQuery(db, `SELECT COUNT(*) FROM bookmarks WHERE ${where}`);
    const limitClause = typeof options.limit === 'number' && options.limit > 0
      ? ` LIMIT ${Math.floor(options.limit)}`
      : '';

    const rows = db.exec(
      `SELECT id, author_handle, text, links_json, article_title, article_text, article_site, quoted_tweet_json, categories, primary_category, domains, primary_domain
       FROM bookmarks
       WHERE ${where}
       ORDER BY id ASC${limitClause}`,
    );

    const items: ExportedBookmarkItem[] = rows.length
      ? rows[0].values.map((r) => ({
          id: String(r[0]),
          authorHandle: r[1] ? String(r[1]) : null,
          text: sanitizeText(String(r[2] ?? ''), 300),
          links: r[3] ? String(r[3]) : null,
          articleTitle: r[4] ? sanitizeText(String(r[4]), 200) : null,
          articleText: r[5] ? sanitizeText(String(r[5]), 500) : null,
          articleSite: r[6] ? String(r[6]) : null,
          quotedText: extractQuotedText(r[7]),
          categories: r[8] ? String(r[8]) : null,
          primaryCategory: r[9] ? String(r[9]) : null,
          domains: r[10] ? String(r[10]) : null,
          primaryDomain: r[11] ? String(r[11]) : null,
        }))
      : [];

    return {
      type,
      totalRemaining,
      count: items.length,
      items,
    };
  } finally {
    db.close();
  }
}

export async function applyAgentClassifications(
  entries: AgentClassificationInput[],
  options?: { dbPath?: string },
): Promise<AgentClassifyApplyResult> {
  const { db, dbPath } = await openBookmarksDb(options?.dbPath);

  try {
    const existingRows = db.exec('SELECT id FROM bookmarks');
    const existingIds = new Set<string>(
      existingRows.length ? existingRows[0].values.map((r) => String(r[0])) : [],
    );

    const catStmt = db.prepare('UPDATE bookmarks SET categories = ?, primary_category = ? WHERE id = ?');
    const domStmt = db.prepare('UPDATE bookmarks SET domains = ?, primary_domain = ? WHERE id = ?');

    let updatedCategories = 0;
    let updatedDomains = 0;
    let skipped = 0;

    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string' || !existingIds.has(entry.id)) {
        skipped += 1;
        continue;
      }

      const cats = normalizeSlugs(entry.categories);
      const doms = normalizeSlugs(entry.domains);

      let didUpdate = false;

      if (cats.length > 0) {
        const primaryCat =
          (typeof entry.primaryCategory === 'string' && entry.primaryCategory.trim().toLowerCase()) ||
          (doms.length === 0 && typeof entry.primary === 'string' && entry.primary.trim().toLowerCase()) ||
          cats[0];
        const finalCats = cats.includes(primaryCat) ? cats : [primaryCat, ...cats];
        catStmt.run([finalCats.join(','), primaryCat, entry.id]);
        updatedCategories += 1;
        didUpdate = true;
      }

      if (doms.length > 0) {
        const primaryDom =
          (typeof entry.primaryDomain === 'string' && entry.primaryDomain.trim().toLowerCase()) ||
          (cats.length === 0 && typeof entry.primary === 'string' && entry.primary.trim().toLowerCase()) ||
          doms[0];
        const finalDoms = doms.includes(primaryDom) ? doms : [primaryDom, ...doms];
        domStmt.run([finalDoms.join(','), primaryDom, entry.id]);
        updatedDomains += 1;
        didUpdate = true;
      }

      if (!didUpdate) {
        skipped += 1;
      }
    }

    catStmt.free();
    domStmt.free();

    if (updatedCategories > 0 || updatedDomains > 0) {
      saveDb(db, dbPath);
    }

    const remainingCategories = countQuery(
      db,
      `SELECT COUNT(*) FROM bookmarks WHERE primary_category = 'unclassified' OR primary_category IS NULL`,
    );
    const remainingDomains = countQuery(
      db,
      `SELECT COUNT(*) FROM bookmarks WHERE primary_domain IS NULL`,
    );

    return {
      updatedCategories,
      updatedDomains,
      skipped,
      remainingCategories,
      remainingDomains,
    };
  } finally {
    db.close();
  }
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function registerAgentClassifyCommands(program: Command): void {
  const cmd = program
    .command('agent-classify')
    .description('Export/apply bookmark classifications for external agents (OpenBot, Antigravity, etc.)');

  cmd
    .command('status')
    .description('Show remaining unclassified bookmark counts')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { json?: boolean }) => {
      const status = await getAgentClassifyStatus();
      if (opts.json) {
        process.stdout.write(JSON.stringify(status, null, 2) + '\n');
        return;
      }
      console.log(`Total bookmarks: ${status.total}`);
      console.log(`Categories: ${status.categoriesDone}/${status.total} (${status.categoriesRemaining} remaining)`);
      console.log(`Domains:    ${status.domainsDone}/${status.total} (${status.domainsRemaining} remaining)`);
    });

  cmd
    .command('export')
    .description('Export unclassified bookmarks (including article/quoted text) as JSON for agent classification')
    .option('--type <type>', 'categories, domains, or both', 'both')
    .option('--limit <n>', 'Max bookmarks to export', (v) => Number.parseInt(v, 10))
    .option('--include-unknown', 'Also export bookmarks currently labeled unknown or uncategorized', false)
    .option('--all', 'Export all bookmarks, including already classified', false)
    .option('--out <path>', 'Write JSON output to a file instead of stdout')
    .action(async (opts: { type?: string; limit?: number; includeUnknown?: boolean; all?: boolean; out?: string }) => {
      const type = (opts.type ?? 'both') as ClassifyExportType;
      if (!['categories', 'domains', 'both'].includes(type)) {
        throw new Error(`Invalid --type "${type}". Use categories, domains, or both.`);
      }
      const result = await exportUnclassifiedBookmarks({
        type,
        limit: opts.limit,
        includeUnknown: opts.includeUnknown,
        all: opts.all,
      });
      const json = JSON.stringify(result, null, 2) + '\n';
      if (opts.out) {
        fs.writeFileSync(opts.out, json, 'utf8');
        process.stdout.write(JSON.stringify({ out: opts.out, count: result.count, totalRemaining: result.totalRemaining }) + '\n');
      } else {
        process.stdout.write(json);
      }
    });

  cmd
    .command('apply')
    .description('Apply agent-generated classifications from a JSON file or stdin')
    .option('--file <path>', 'Path to JSON file containing classification array')
    .option('--stdin', 'Read classification JSON array from stdin', false)
    .action(async (opts: { file?: string; stdin?: boolean }) => {
      if (!opts.file && !opts.stdin) {
        throw new Error('Provide --file <path> or --stdin.');
      }
      const raw = opts.file ? fs.readFileSync(opts.file, 'utf8') : await readStdinText();
      const parsed = JSON.parse(raw);
      const entries: AgentClassificationInput[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.items)
          ? parsed.items
          : [];
      if (!Array.isArray(entries) || entries.length === 0) {
        throw new Error('Input JSON must be a non-empty array (or { "items": [...] }).');
      }
      const result = await applyAgentClassifications(entries);
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    });
}