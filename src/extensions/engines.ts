export interface ExtraEngineConfig {
  bin: string;
  args: (prompt: string, engine?: { model?: string; effort?: string }) => string[];
}

/**
 * Registers fork-local LLM engines (such as Google Antigravity CLI `agy`)
 * via a 2-line hook in src/engine.ts so upstream merges stay conflict-free.
 */
export function registerExtraEngines(
  knownEngines: Record<string, ExtraEngineConfig>,
  preferenceOrder: string[],
): void {
  knownEngines.agy = {
    bin: 'agy',
    args: (p, engine) => [
      '-p',
      p,
      '--output-format',
      'text',
      '--disable-slash-commands',
      ...(engine?.model ? ['--model', engine.model] : []),
      ...(engine?.effort ? ['--effort', engine.effort] : []),
    ],
  };

  if (!preferenceOrder.includes('agy')) {
    preferenceOrder.unshift('agy');
  }
}