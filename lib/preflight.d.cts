export interface Check {
  ok: boolean;
  message?: string;
}
export interface GhCheck extends Check {
  version?: string;
}
export const GH_MIN: number[];
export const PLATFORM_REFUSAL: string;
export function checkPlatform(platform: string): Check;
export function checkNode(version: string): Check;
export function checkGh(versionOutput: string): GhCheck;
