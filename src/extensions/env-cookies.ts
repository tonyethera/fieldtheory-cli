import fs from 'node:fs';
import { loadEnv } from '../config.js';

function readSecret(envKey: string, fileEnvKey: string): string | undefined {
  const direct = process.env[envKey]?.trim();
  if (direct) return direct;
  const filePath = process.env[fileEnvKey]?.trim();
  if (filePath && fs.existsSync(filePath)) {
    const content = fs.readFileSync(filePath, 'utf8').trim();
    if (content) return content;
  }
  return undefined;
}

/**
 * Fallback cookie resolver for `fieldtheory sync` and `fieldtheory sync --gaps`.
 * Reads FT_X_CT0 / FT_X_AUTH_TOKEN (or FT_X_CT0_FILE / FT_X_AUTH_TOKEN_FILE)
 * from environment or `~/.fieldtheory/bookmarks/.env` when `--cookies` is omitted.
 */
export function resolveEnvCookies(): { csrfToken?: string; cookieHeader?: string } {
  loadEnv();
  const csrfToken = readSecret('FT_X_CT0', 'FT_X_CT0_FILE');
  if (!csrfToken) return {};
  const authToken = readSecret('FT_X_AUTH_TOKEN', 'FT_X_AUTH_TOKEN_FILE');
  const parts = [`ct0=${csrfToken}`];
  if (authToken) parts.push(`auth_token=${authToken}`);
  return { csrfToken, cookieHeader: parts.join('; ') };
}