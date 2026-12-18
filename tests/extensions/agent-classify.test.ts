import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, saveDb } from '../../src/db.js';
import {
  exportUnclassifiedBookmarks,
  applyAgentClassifications,
  getAgentClassifyStatus,
} from '../../src/extensions/agent-classify.js';

describe('agent-classify extension', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-agent-classify-'));
    dbPath = path.join(tmpDir, 'bookmarks.db');
    const db = await openDb(dbPath);
    db.run(`
      CREATE TABLE bookmarks (
        id TEXT PRIMARY KEY,
        text TEXT,
        author_handle TEXT,
        links_json TEXT,
        categories TEXT,
        primary_category TEXT,
        domains TEXT,
        primary_domain TEXT
      )
    `);
    db.run(`INSERT INTO bookmarks VALUES ('1', 'Check out this new Rust CLI tool', 'alice', NULL, NULL, 'unclassified', NULL, NULL)`);
    db.run(`INSERT INTO bookmarks VALUES ('2', 'Deep dive into transformer attention', 'bob', NULL, 'research', 'research', NULL, NULL)`);
    db.run(`INSERT INTO bookmarks VALUES ('3', 'Already done bookmark', 'carol', NULL, 'opinion', 'opinion', 'finance', 'finance')`);
    saveDb(db, dbPath);
    db.close();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reports accurate status and exports only unclassified bookmarks', async () => {
    const status = await getAgentClassifyStatus({ dbPath });
    assert.deepEqual(status, {
      total: 3,
      categoriesDone: 2,
      categoriesRemaining: 1,
      domainsDone: 1,
      domainsRemaining: 2,
    });

    const catExport = await exportUnclassifiedBookmarks({ type: 'categories', dbPath });
    assert.equal(catExport.totalRemaining, 1);
    assert.deepEqual(catExport.items.map((i) => i.id), ['1']);

    const domExport = await exportUnclassifiedBookmarks({ type: 'domains', dbPath });
    assert.equal(domExport.totalRemaining, 2);
    assert.deepEqual(domExport.items.map((i) => i.id), ['1', '2']);

    const limited = await exportUnclassifiedBookmarks({ type: 'domains', limit: 1, dbPath });
    assert.equal(limited.totalRemaining, 2);
    assert.equal(limited.count, 1);
  });

  it('applies categories, domains, or both and skips unknown IDs', async () => {
    const result = await applyAgentClassifications(
      [
        {
          id: '1',
          categories: [' Tool ', 'tool', 'launch'],
          primaryCategory: 'Tool',
          domains: ['DevOps', 'ai'],
          primaryDomain: 'devops',
        },
        {
          id: '2',
          domains: ['AI'],
          primary: 'ai',
        },
        {
          id: '999',
          categories: ['opinion'],
        },
      ],
      { dbPath },
    );

    assert.deepEqual(result, {
      updatedCategories: 1,
      updatedDomains: 2,
      skipped: 1,
      remainingCategories: 0,
      remainingDomains: 0,
    });

    const db = await openDb(dbPath);
    try {
      const rows = db.exec(`SELECT id, categories, primary_category, domains, primary_domain FROM bookmarks ORDER BY id`);
      assert.deepEqual(rows[0].values, [
        ['1', 'tool,launch', 'tool', 'devops,ai', 'devops'],
        ['2', 'research', 'research', 'ai', 'ai'],
        ['3', 'opinion', 'opinion', 'finance', 'finance'],
      ]);
    } finally {
      db.close();
    }
  });
});