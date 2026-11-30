/**
 * The soft-reload value other resources read.
 *
 * These are the shapes only: the addon's server runtime implements the
 * transitions. They are plain `.ts` on purpose — declaration emit copies them
 * into `types/generated`, which the published package exports, and they must not
 * import engine types so that a consumer on either type set can compile them.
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
