export type SessionCommit = { id: string; sessionIds: readonly string[] };

type BaseFiles = {
  filesMergedFromBase: readonly string[];
  filesChangedBeforeRound: readonly string[];
  filesUnlikeBase: readonly string[];
};

// A file the card had changed before counts even when it is as the base has it: the round undid the card's own work.
export function withoutFilesFromBase(changed: readonly string[], base: BaseFiles): string[] {
  const merged = new Set(base.filesMergedFromBase);
  const countsAnyway = new Set([...base.filesChangedBeforeRound, ...base.filesUnlikeBase]);
  return changed.filter((file) => !merged.has(file) || countsAnyway.has(file));
}

export function splitBySession(
  commits: readonly SessionCommit[],
  roundSessionIds: readonly string[],
): { ofRound: SessionCommit[]; ofOthers: SessionCommit[] } {
  const isOfOthers = ({ sessionIds }: SessionCommit) =>
    sessionIds.length > 0 && !sessionIds.some((id) => roundSessionIds.includes(id));
  return { ofRound: commits.filter((commit) => !isOfOthers(commit)), ofOthers: commits.filter(isOfOthers) };
}

// A file that both touched counts, and so does one that no commit explains.
export function withoutFilesOnlyOthersTouched(
  changed: readonly string[],
  touched: { byRound: ReadonlySet<string>; byOthers: ReadonlySet<string> },
): string[] {
  return changed.filter((file) => touched.byRound.has(file) || !touched.byOthers.has(file));
}
