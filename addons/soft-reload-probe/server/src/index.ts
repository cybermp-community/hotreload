/**
 * Development probe for the hotreload soft-reload protocol.
 *
 * It behaves the way a real resource would: on its own stop it looks for a
 * restart the addon issued, and on boot it looks for the reload that put it
 * there — reading the meta key first and the optional export wrapper second.
 * Everything it does is one log line, so a restart of this addon is visible in
 * the server log and nowhere else.
 */
const KEY = 'hotreload';
const me = mp.resources.getCurrentName();

interface ProtocolState {
  v?: number;
  windowMs?: number;
  pending?: Record<string, { seq: number; at: number }>;
  last?: Record<string, { seq: number; at: number }>;
}

function entry(): { seq: number; at: number } | undefined {
  const state = mp.meta.getGlobalMeta<ProtocolState>(KEY);
  if (state?.v !== 1) return undefined;
  const found = state.pending?.[me] ?? state.last?.[me];
  if (found === undefined) return undefined;
  return Date.now() - found.at < (state.windowMs ?? 10_000) ? found : undefined;
}

const found = entry();
console.log(found === undefined ? '[probe] cold' : `[probe] hot ${found.seq}`);

const exportsApi = (mp as unknown as {
  exports?: Record<string, Record<string, unknown>>;
}).exports;
const wrapper = exportsApi?.hotreload?.['wasHotRestart'];
if (typeof wrapper === 'function') {
  console.log(`[probe] wrapper ${String((wrapper as (n: string) => unknown)(me))}`);
}

mp.events.on('resourceStop', () => {
  const current = entry();
  console.log(current === undefined ? '[probe] no flush' : `[probe] flush ${current.seq}`);
});
