/**
 * Types for resources that consume the soft-reload protocol.
 *
 * The addon stores this value in server-global meta under the `hotreload` key.
 * Import the interfaces instead of re-declaring the shape in your resource.
 */
export interface ReloadEntry {
  /** Monotonic per-resource reload counter. */
  seq: number;
  /** When the restart was issued, in `Date.now()` milliseconds. */
  at: number;
}

export interface HotreloadState {
  v: 1;
  /** How long an entry counts as current. */
  windowMs: number;
  /** Restarts that were issued and have not completed. */
  pending: Record<string, ReloadEntry>;
  /** Restarts that completed. */
  last: Record<string, ReloadEntry>;
}
