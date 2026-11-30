import type { connectLive } from "./live.js";

export const PARK_MS: number;
export function connectShared(
  options: Parameters<typeof connectLive>[0],
  deps?: { connect?: typeof connectLive; leaveHook?: (fn: () => void) => void },
): ReturnType<typeof connectLive>;
