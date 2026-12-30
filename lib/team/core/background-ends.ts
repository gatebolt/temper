export type BackgroundEnd = { at: number; exitCode: number | null };

type Line = {
  type?: unknown;
  operation?: unknown;
  content?: unknown;
  timestamp?: unknown;
  origin?: { kind?: unknown };
  message?: { content?: unknown };
  attachment?: { type?: unknown; commandMode?: unknown; prompt?: unknown };
};
type ReportedEnd = { toolUseId: string; exitCode: number | null };

const OPENING = '<task-notification>';
const SYSTEM_NOTICE = '[SYSTEM NOTIFICATION - NOT USER INPUT]';
// What follows these tags is output, which can hold text made to look like a notification.
const OUTPUT_TAG = /<result>|<event>/;
const NEXT_NOTIFICATION = /\s*<task-notification>([\s\S]*?)(?:<\/task-notification>|$)/gy;
const TOOL_USE_ID = /<tool-use-id>([^<]+)<\/tool-use-id>/;
// Claude Code escapes < and > in the description, so a tag in it cannot close the summary early.
const SUMMARY = /<summary>([\s\S]*?)<\/summary>/;
// Read from the end, as the summary quotes the command's description before it says how the command ended.
const EXIT_CODE = /" (?:completed \(exit code (\d+)(?:: [^"\n]*)?\)|failed with exit code (\d+))$/;

// A command's own output can print a notification, so only the lines Claude Code writes them in count.
function notificationText({ type, operation, content, origin, message, attachment }: Line): unknown {
  if (type === 'queue-operation' && operation === 'enqueue') return content;
  if (type === 'user' && origin?.kind === 'task-notification') return message?.content;
  const queued = attachment?.type === 'queued_command' && attachment.commandMode === 'task-notification';
  return type === 'attachment' && queued ? attachment.prompt : undefined;
}

function exitCodeIn(summary: string): number | null {
  const found = EXIT_CODE.exec(summary);
  const code = found?.[1] ?? found?.[2];
  return code === undefined ? null : Number(code);
}

// A notification with no status, as for a command waiting for input, does not report an end.
function reportedEnd(notification: string): ReportedEnd | null {
  const toolUseId = TOOL_USE_ID.exec(notification)?.[1];
  if (toolUseId === undefined || !notification.includes('<status>')) return null;
  return { toolUseId, exitCode: exitCodeIn(SUMMARY.exec(notification)?.[1] ?? '') };
}

function reportedEndsIn(text: string): ReportedEnd[] {
  if (!text.startsWith(OPENING) && !text.startsWith(SYSTEM_NOTICE)) return [];
  const [told = ''] = text.split(OUTPUT_TAG, 1);
  const first = told.indexOf(OPENING);
  if (first === -1) return [];
  const following = told.slice(first).matchAll(NEXT_NOTIFICATION);
  return [...following].flatMap(([, notification = '']) => reportedEnd(notification) ?? []);
}

export function backgroundEnds(lines: readonly object[]): Map<string, BackgroundEnd> {
  const ends = new Map<string, BackgroundEnd>();
  for (const line of lines as readonly Line[]) {
    const text = notificationText(line);
    const at = Date.parse(String(line.timestamp));
    if (typeof text !== 'string' || Number.isNaN(at)) continue;
    for (const { toolUseId, exitCode } of reportedEndsIn(text)) {
      // The session can be told of an end later than it happened.
      if (at < (ends.get(toolUseId)?.at ?? Infinity)) ends.set(toolUseId, { at, exitCode });
    }
  }
  return ends;
}
