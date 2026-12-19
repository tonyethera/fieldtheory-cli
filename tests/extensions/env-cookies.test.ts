import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveEnvCookies } from '../../src/extensions/env-cookies.js';

describe('env-cookies extension', () => {
  const keys = ['FT_X_CT0', 'FT_X_AUTH_TOKEN', 'FT_X_CT0_FILE', 'FT_X_AUTH_TOKEN_FILE'];
  const saved: Record<string, string | undefined> = {};
  let tmpDir: string | undefined;

  afterEach(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  it('reads direct FT_X_CT0 and FT_X_AUTH_TOKEN env vars', () => {
    for (const k of keys) { saved[k] = process.env[k]; delete process.env[k]; }
    process.env.FT_X_CT0 = 'test_ct0_val';
    process.env.FT_X_AUTH_TOKEN = 'test_auth_val';

    const res = resolveEnvCookies();
    assert.deepEqual(res, {
      csrfToken: 'test_ct0_val',
      cookieHeader: 'ct0=test_ct0_val; auth_token=test_auth_val',
    });
  });

  it('reads FT_X_CT0_FILE and FT_X_AUTH_TOKEN_FILE paths', () => {
    for (const k of keys) { saved[k] = process.env[k]; delete process.env[k]; }
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-env-cookies-'));
    const ct0File = path.join(tmpDir, 'ct0');
    const authFile = path.join(tmpDir, 'auth');
    fs.writeFileSync(ct0File, 'file_ct0\n', 'utf8');
    fs.writeFileSync(authFile, 'file_auth\n', 'utf8');
    process.env.FT_X_CT0_FILE = ct0File;
    process.env.FT_X_AUTH_TOKEN_FILE = authFile;

    const res = resolveEnvCookies();
    assert.deepEqual(res, {
      csrfToken: 'file_ct0',
      cookieHeader: 'ct0=file_ct0; auth_token=file_auth',
    });
  });
});