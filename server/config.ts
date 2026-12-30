import os from 'node:os';
import path from 'node:path';

const home = os.homedir();

/** Runtime settings. Override with environment variables. */
export const config = {
  port: Number(process.env.DOCENT_PORT ?? 4400),
  owner: process.env.DOCENT_OWNER ?? 'AdCellerant',
  /** The Jira site that the Sprint board reads. */
  jira: process.env.DOCENT_JIRA ?? 'adcellerant.atlassian.net',
  /** Your own clones, and the Home Repo that holds them. Docent copies from them for reviews. For a Jira item it adds a worktree beside the clone. */
  reposRoot: process.env.DOCENT_REPOS_ROOT ?? path.join(home, 'Adcellerant'),
  dataDir: process.env.DOCENT_DATA_DIR ?? path.join(home, '.docent'),
  claude: process.env.DOCENT_CLAUDE ?? path.join(home, '.local/bin/claude'),
  syncMs: 60_000,
  models: { explain: 'haiku', tour: 'sonnet' },
};

/**
 * The environment for every Claude process. API credentials are removed, so
 * Docent always uses the Claude subscription and cannot start API billing.
 */
export function claudeEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDECODE']) delete env[k];
  return env;
}
