// Types of live.js for the tests. Not used by the pages.
export function connectLive(options: {
  wsPath: string;
  pollPath: string;
  version: number;
  goneState?: string;
  onSnapshot: (snapshot: object) => void;
  onStatus?: (state: string, version: number) => void;
  pingMs?: number;
  pongMs?: number;
}): {
  refresh: () => Promise<void>;
  accept: (snapshot: object) => void;
  readonly version: number;
  readonly connected: boolean;
  close: () => void;
};
