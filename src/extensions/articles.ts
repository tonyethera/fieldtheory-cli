import fs from 'node:fs';
import { Command } from 'commander';
import { openDb, saveDb } from '../db.js';
import { buildIndex } from '../bookmarks-db.js';
import { twitterBookmarksIndexPath } from '../paths.js';

export type ArticleKind = 'x-article' | 'linked-article';

export interface ArticleTagResult {
  totalArticles: number;
  xArticles: number;
  linkedArticles: number;
  updated: number;
}

export interface ArticleItem {
  id: string;
  url: string;
  authorHandle: string | null;
  postedAt: string | null;
  kind: ArticleKind;
  tags: string[];
  articleTitle: string | null;
  articleSite: string | null;
  hasBody: boolean;
  primaryCategory: string | null;
  primaryDomain: string | null;
  textPreview: string;
}

export interface ArticleStatsResult {
  totalArticles: number;
  xArticles: number;
  linkedArticles: number;
  withBody: number;
  missingBody: number;
}

async function openBookmarksDb(customDbPath?: string) {
  const dbPath = customDbPath ?? twitterBookmarksIndexPath();
  if (!customDbPath && !fs.existsSync(dbPath)) {
    await buildIndex();
  }
  const db = await openDb(dbPath);
  for (const col of [
    'tags_json TEXT',
    'domains TEXT',
    'primary_domain TEXT',
    'article_title TEXT',
    'article_text TEXT',
    'article_site TEXT',
  ]) {
    try { db.run(`ALTER TABLE bookmarks ADD COLUMN ${col}`); } catch { /* already exists */ }
  }
  return { db, dbPath };
}

function parseTags(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim().toLowerCase());
    }
  } catch {
    /* ignore malformed json */
  }
  return [];
}

function isXArticle(text: string, linksJson: string | null): boolean {
  return /x\.com\/i\/article\//i.test(text) || Boolean(linksJson && /x\.com\/i\/article\//i.test(linksJson));
}

function hasArticleContent(title: string | null, body: string | null, site: string | null): boolean {
  return Boolean((title && title.trim()) || (body && body.trim()) || (site && site.trim()));
}

export async function tagArticles(options?: { dbPath?: string }): Promise<ArticleTagResult> {
  const { db, dbPath } = await openBookmarksDb(options?.dbPath);
  try {
    const rows = db.exec(
      `SELECT id, text, links_json, article_title, article_text, article_site, tags_json FROM bookmarks`,
    );

    let totalArticles = 0;
    let xArticles = 0;
    let linkedArticles = 0;
    let updated = 0;

    if (rows.length) {
      const stmt = db.prepare('UPDATE bookmarks SET tags_json = ? WHERE id = ?');
      for (const r of rows[0].values) {
        const id = String(r[0]);
        const text = String(r[1] ?? '');
        const linksJson = r[2] ? String(r[2]) : null;
        const title = r[3] ? String(r[3]) : null;
        const body = r[4] ? String(r[4]) : null;
        const site = r[5] ? String(r[5]) : null;
        const existingTags = parseTags(r[6]);

        const isX = isXArticle(text, linksJson);
        const hasContent = hasArticleContent(title, body, site);

        if (!isX && !hasContent) continue;

        totalArticles += 1;
        const desired = new Set(existingTags);
        desired.add('article');
        if (isX) {
          xArticles += 1;
          desired.add('x-article');
        } else {
          linkedArticles += 1;
          desired.add('linked-article');
        }

        const nextTags = Array.from(desired).sort();
        const prevNormalized = Array.from(new Set(existingTags)).sort();
        if (JSON.stringify(nextTags) !== JSON.stringify(prevNormalized)) {
          stmt.run([JSON.stringify(nextTags), id]);
          updated += 1;
        }
      }
      stmt.free();
    }

    if (updated > 0) {
      saveDb(db, dbPath);
    }

    return { totalArticles, xArticles, linkedArticles, updated };
  } finally {
    db.close();
  }
}

export async function listArticles(options?: {
  kind?: 'all' | ArticleKind;
  limit?: number;
  enrichedOnly?: boolean;
  missingBody?: boolean;
  dbPath?: string;
}): Promise<ArticleItem[]> {
  const { db } = await openBookmarksDb(options?.dbPath);
  try {
    const rows = db.exec(
      `SELECT id, url, author_handle, posted_at, text, links_json, article_title, article_text, article_site, tags_json, primary_category, primary_domain
       FROM bookmarks
       ORDER BY id DESC`,
    );

    const items: ArticleItem[] = [];
    if (rows.length) {
      for (const r of rows[0].values) {
        const text = String(r[4] ?? '');
        const linksJson = r[5] ? String(r[5]) : null;
        const title = r[6] ? String(r[6]) : null;
        const body = r[7] ? String(r[7]) : null;
        const site = r[8] ? String(r[8]) : null;
        const tags = parseTags(r[9]);

        const isX = isXArticle(text, linksJson) || tags.includes('x-article');
        const hasBody = Boolean((title && title.trim()) || (body && body.trim()));
        const isLinked = !isX && (hasBody || Boolean(site && site.trim()) || tags.includes('linked-article'));

        if (!isX && !isLinked) continue;

        const kind: ArticleKind = isX ? 'x-article' : 'linked-article';
        if (options?.kind && options.kind !== 'all' && kind !== options.kind) continue;
        if (options?.enrichedOnly && !hasBody) continue;
        if (options?.missingBody && hasBody) continue;

        items.push({
          id: String(r[0]),
          url: String(r[1] ?? ''),
          authorHandle: r[2] ? String(r[2]) : null,
          postedAt: r[3] ? String(r[3]) : null,
          kind,
          tags,
          articleTitle: title,
          articleSite: site,
          hasBody,
          primaryCategory: r[10] ? String(r[10]) : null,
          primaryDomain: r[11] ? String(r[11]) : null,
          textPreview: text.replace(/\s+/g, ' ').trim().slice(0, 120),
        });
      }
    }

    if (typeof options?.limit === 'number' && options.limit > 0) {
      return items.slice(0, options.limit);
    }
    return items;
  } finally {
    db.close();
  }
}

export async function getArticleStats(options?: { dbPath?: string }): Promise<ArticleStatsResult> {
  const items = await listArticles({ kind: 'all', dbPath: options?.dbPath });
  const xArticles = items.filter((i) => i.kind === 'x-article').length;
  const linkedArticles = items.filter((i) => i.kind === 'linked-article').length;
  const withBody = items.filter((i) => i.hasBody).length;
  return {
    totalArticles: items.length,
    xArticles,
    linkedArticles,
    withBody,
    missingBody: items.length - withBody,
  };
}

export function registerArticleCommands(program: Command): void {
  const cmd = program
    .command('articles')
    .description('Tag, list, and inspect saved X Articles and linked articles');

  cmd
    .command('tag')
    .description('Auto-tag X Articles (article, x-article) and linked articles (article, linked-article) in tags_json')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { json?: boolean }) => {
      const result = await tagArticles();
      if (opts.json) {
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
        return;
      }
      console.log(`Articles tagged: ${result.totalArticles} total (${result.xArticles} X Articles, ${result.linkedArticles} linked articles; ${result.updated} updated)`);
    });

  cmd
    .command('stats')
    .description('Show article counts and body backfill coverage')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { json?: boolean }) => {
      const stats = await getArticleStats();
      if (opts.json) {
        process.stdout.write(JSON.stringify(stats, null, 2) + '\n');
        return;
      }
      console.log(`Total articles: ${stats.totalArticles} (${stats.xArticles} X Articles, ${stats.linkedArticles} linked)`);
      console.log(`Body fetched:   ${stats.withBody}/${stats.totalArticles} (${stats.missingBody} missing)`);
    });

  cmd
    .command('list')
    .description('List saved articles')
    .option('--kind <kind>', 'all, x-article, or linked-article', 'all')
    .option('--limit <n>', 'Max articles to show', (v) => Number.parseInt(v, 10), 25)
    .option('--enriched', 'Only show articles with fetched title/body', false)
    .option('--missing-body', 'Only show articles missing title/body', false)
    .option('--json', 'Output JSON', false)
    .action(async (opts: { kind?: string; limit?: number; enriched?: boolean; missingBody?: boolean; json?: boolean }) => {
      const kind = (opts.kind ?? 'all') as 'all' | ArticleKind;
      if (!['all', 'x-article', 'linked-article'].includes(kind)) {
        throw new Error(`Invalid --kind "${kind}". Use all, x-article, or linked-article.`);
      }
      const items = await listArticles({
        kind,
        limit: opts.limit,
        enrichedOnly: opts.enriched,
        missingBody: opts.missingBody,
      });
      if (opts.json) {
        process.stdout.write(JSON.stringify(items, null, 2) + '\n');
        return;
      }
      for (const item of items) {
        const label = item.articleTitle ?? item.textPreview;
        const domain = item.primaryDomain ?? 'unknown';
        const status = item.hasBody ? 'body' : 'no-body';
        console.log(`[${item.kind}|${status}|${domain}] @${item.authorHandle ?? 'unknown'} (${item.postedAt ?? 'no-date'}) — ${label}`);
      }
    });
}