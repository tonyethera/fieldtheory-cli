import type { Command } from 'commander';
import { registerAgentClassifyCommands } from './agent-classify.js';
import { registerArticleCommands } from './articles.js';

/**
 * Fork-local extensions registered via a single hook in src/cli.ts
 * so upstream merges stay conflict-free.
 */
export function registerExtensions(program: Command): void {
  registerAgentClassifyCommands(program);
  registerArticleCommands(program);
}