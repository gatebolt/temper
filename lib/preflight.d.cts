export interface Check {
  ok: boolean;
  message?: string;
}
export interface VersionCheck extends Check {
  version?: string;
}
export const GH_MIN: number[];
export const CLAUDE_MIN: number[];
export const PLATFORM_REFUSAL: string;
export function checkPlatform(platform: string): Check;
export function checkNode(version: string): Check;
export function checkGh(versionOutput: string): VersionCheck;
export function checkClaude(versionOutput: string): VersionCheck;
