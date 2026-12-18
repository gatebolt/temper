export type SandboxLimits = { memory: string; cpus: number; disk: string; processes: number };

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 };
