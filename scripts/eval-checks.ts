type AuthStatus = {
  loggedIn?: boolean;
  authMethod?: string;
  apiProvider?: string;
  subscriptionType?: string | null;
};

export function nodeProblem(version: string, required: string): string | null {
  const needed = majorVersion(required);
  if (majorVersion(version) >= needed) return null;
  return `The evals need Node ${needed} or later, and this is Node ${version}. Run \`fnm use\`, then try again.`;
}

export function loginProblem(authStatus: string): string | null {
  const { loggedIn, authMethod, apiProvider, subscriptionType } = parseStatus(authStatus);
  if (loggedIn && authMethod === 'claude.ai' && apiProvider === 'firstParty' && subscriptionType) return null;
  return [
    'The evals run on a Claude subscription, and Claude Code is not using one. Run `claude auth login`.',
    "If you are logged in, another credential may be set in your shell or in Claude's settings: remove it.",
  ].join('\n');
}

function majorVersion(text: string): number {
  return Number(/\d+/.exec(text)?.[0]);
}

function parseStatus(text: string): AuthStatus {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}
