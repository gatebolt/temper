export const BOT_ROLE = 'ai-snr-dev';

export const BOT_RIGHTS = {
  workspace: ['read'],
  project: ['read'],
  task: ['create', 'read', 'update', 'assign'],
  label: ['create', 'read', 'update'],
};

export const ALL_RIGHTS = {
  workspace: ['read', 'update', 'delete', 'manage_settings'],
  project: ['read', 'update', 'delete', 'share'],
  task: ['create', 'read', 'update', 'delete', 'assign'],
  label: ['create', 'read', 'update', 'delete'],
  organization: ['update', 'delete'],
  member: ['create', 'update', 'delete'],
  invitation: ['create', 'cancel'],
  team: ['create', 'update', 'delete'],
  ac: ['create', 'read', 'update', 'delete'],
};

const names = (rights) => Object.entries(rights).flatMap(([resource, actions]) => actions.map((action) => `${resource}:${action}`));

// Kaneo answers a non-member 401 USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION: it holds no right there.
async function holds(client, workspaceId, permissions) {
  let answer;
  try {
    answer = await client.request('POST', '/auth/organization/has-permission', { organizationId: workspaceId, permissions });
  } catch (err) {
    if (err.code === 'USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION') return false;
    throw err;
  }
  if (typeof answer?.success !== 'boolean') throw new Error('Kaneo answered POST organization/has-permission with an unexpected shape');
  return answer.success;
}

const holdsOne = (client, workspaceId, name) => {
  const [resource, action] = name.split(':');
  return holds(client, workspaceId, { [resource]: [action] });
};

// The bot must hold every right it is agreed and none besides: a missing one stalls a card, an extra one is a risk.
export async function checkRights(client, workspaceId) {
  const wanted = names(BOT_RIGHTS);
  const missing = [];
  if (!(await holds(client, workspaceId, BOT_RIGHTS))) {
    for (const name of wanted) if (!(await holdsOne(client, workspaceId, name))) missing.push(name);
  }
  const extra = [];
  for (const name of names(ALL_RIGHTS).filter((n) => !wanted.includes(n))) {
    if (await holdsOne(client, workspaceId, name)) extra.push(name);
  }
  return missing.length || extra.length ? { ok: false, extra, missing } : { ok: true };
}
