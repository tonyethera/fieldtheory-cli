import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, saveDb } from '../../src/db.js';
import { tagArticles, listArticles, getArticleStats } from '../../src/extensions/articles.js';

describe('articles extension', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-articles-'));
    dbPath = path.join(tmpDir, 'bookmarks.db');
    const db = await openDb(dbPath);
    db.run(`
      CREATE TABLE bookmarks (
        id TEXT PRIMARY KEY,
        url TEXT,
        author_handle TEXT,
        posted_at TEXT,
        text TEXT,
        links_json TEXT,
        article_title TEXT,
        article_text TEXT,
        article_site TEXT,
        tags_json TEXT,
        primary_category TEXT,
        primary_domain TEXT
      )
    `);
    db.run(`INSERT INTO bookmarks VALUES ('1', 'https://x.com/a/status/1', 'alice', 'Wed Dec 16 19:59:06 +0000 2026', 'x.com/i/article/111', '["https://x.com/i/article/111"]', NULL, NULL, NULL, '["saved"]', 'uncategorized', 'unknown')`);
    db.run(`INSERT INTO bookmarks VALUES ('2', 'https://x.com/b/status/2', 'bob', 'Thu Dec 17 10:00:00 +0000 2026', 'Great essay', '["https://example.com/post"]', 'How Agents Work', 'Full text...', 'example.com', NULL, 'technique', 'ai')`);
    db.run(`INSERT INTO bookmarks VALUES ('3', 'https://x.com/c/status/3', 'carol', 'Fri Dec 18 09:00:00 +0000 2026', 'Just a regular tweet', NULL, NULL, NULL, NULL, NULL, 'opinion', 'startups')`);
    saveDb(db, dbPath);
    db.close();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('tags X Articles and linked articles while preserving existing tags', async () => {
    const res = await tagArticles({ dbPath });
    assert.deepEqual(res, {
      totalArticles: 2,
      xArticles: 1,
      linkedArticles: 1,
      updated: 2,
    });

    // Idempotent second run
    const res2 = await tagArticles({ dbPath });
    assert.equal(res2.updated, 0);

    const stats = await getArticleStats({ dbPath });
    assert.deepEqual(stats, {
      totalArticles: 2,
      xArticles: 1,
      linkedArticles: 1,
      withBody: 1,
      missingBody: 1,
    });

    const xOnly = await listArticles({ kind: 'x-article', dbPath });
    assert.equal(xOnly.length, 1);
    assert.deepEqual(xOnly[0].tags, ['article', 'saved', 'x-article']);

    const enriched = await listArticles({ enrichedOnly: true, dbPath });
    assert.equal(enriched.length, 1);
    assert.equal(enriched[0].id, '2');
    assert.deepEqual(enriched[0].tags, ['article', 'linked-article']);
  });
});