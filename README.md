# CyberMP hotreload

<p align="center"><a href="./README.md">English</a> | <a href="./README.ru.md">Русский</a></p>

A server resource that restarts other resources when their files change, and
tells them the restart was a hot reload so they can keep player state instead of
respawning everyone.

It only acts in development: with `NODE_ENV` set to anything but `development`
the resource registers nothing.

## What it does

- A resource opts in by setting `hotreload = true` in its own `resource.toml`.
- The addon watches the files that manifest names — `client_script`,
  `server_script`, `shared_script` — and restarts the resource through
  `mp.resources.restart(name)` when one of them changes.
- One restart per change: changes that arrive while a restart is running are
  ignored, and a restart that fails does not leave the resource stuck.
- Load order does not matter. A resource that started before the addon is picked
  up by a boot sweep, so `cybermp add` can place the addon anywhere.
- Inside a container (`IS_DOCKER=true`, as the project template's compose file
  sets) watchers switch to polling, because inotify events do not cross a bind
  mount reliably.

## Install

```sh
pnpm exec cybermp add gh:<owner>/<repo>@v1.0.0
```

`<owner>/<repo>` is this repository on GitHub. The addon is delivered as a
prebuilt release archive, so nothing is built inside your project.

## Soft reload

A restart is a stop and a start: the resource's own initialization runs again.
Without help, that usually means players are treated as new connections and get
respawned. The addon cannot change how the server restarts a resource, but it
records the reload so the resource can tell a hot restart from a cold boot.

The state lives in server-global meta under the key `hotreload`, owned by the
server and therefore still readable after the resource restarts:

```ts
interface HotreloadState {
  v: 1;
  windowMs: number;                                    // 10_000
  pending: Record<string, { seq: number; at: number }>; // restart issued
  last: Record<string, { seq: number; at: number }>;    // restart finished
}
```

Read it in your resource:

```ts
const me = mp.resources.getCurrentName();
const state = mp.meta.getGlobalMeta<HotreloadState>('hotreload');
const entry = state?.v === 1 ? (state.pending[me] ?? state.last[me]) : undefined;
const isHotReload = entry !== undefined && Date.now() - entry.at < state.windowMs;
```

- `pending[me]` is written before the addon calls `restart`, so your
  `resourceStop` handler can see it and flush state.
- After the restart `anyServerResourceStart` moves the entry to `last[me]` with
  the same `seq`, so your initialization can see it too, whichever runs first.
- Check the timestamp. An entry older than `windowMs` is not a reload.

A minimal soft-reload recipe:

```ts
const me = mp.resources.getCurrentName();
const hot = isHotReload(me);          // helper above

if (hot) {
  for (const player of mp.players.toArray()) restorePlayer(player); // no respawn
} else {
  // first start of the server: normal initialization
}

mp.events.on('resourceStop', () => {
  if (!isHotReload(me)) return;
  for (const player of mp.players.toArray()) savePlayer(player);
});
```

If the server build provides `mp.exports` for server resources, the addon also
registers `mp.exports.hotreload.wasHotRestart(name)` and
`mp.exports.hotreload.reloadInfo(name)`, which answer with the same logic. The
meta key is the supported contract; the exports are a convenience and are not
declared by `@cybermp/server-types`, so treat them as optional:

```ts
const viaExports = mp.exports?.hotreload?.wasHotRestart?.(me);
```

## Development

```sh
pnpm install
pnpm test          # unit tests of the manifest, registry and protocol modules
pnpm typecheck
pnpm run check     # addon contract and server.toml order
pnpm run build     # writes resources/hotreload
pnpm download      # fetch the CyberMP server binaries
pnpm dev           # NODE_ENV=development, the only mode where the addon acts
```

The repository also contains `addons/soft-reload-probe`, a development addon that
logs `flush` on its own stop and `hot`/`cold` on boot. It is disabled by default;
remove it from `addons.disabled` in `cybermp.config.json`, rebuild, and edit its
built script to watch the protocol work:

```sh
pnpm run build && pnpm dev
# in another terminal, after editing resources/soft-reload-probe/server.js:
#   [probe] flush 1
#   [probe] hot 1
#   [probe] wrapper true
```

## Release

The addon version lives in `addons/hotreload/package.json` and in
`addons/hotreload/resource.toml`; the tag must be `v<version>`.

1. Bump both versions in one commit.
2. `node scripts/check-version.mjs` — confirms the two files agree.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`. The release workflow
   runs the tests, packs the addon, builds `hotreload.zip` with `package.json`,
   `resource.toml` and `server.js` at the archive root, and creates a draft
   release.
4. Publish the draft.

## Upgrading from the old releases

The resource name is unchanged (`hotreload`), so `server.toml` keeps its entry.
What changed: the server script moved from `server/dist/index.js` to `server.js`,
and the archive now carries a `package.json` marker. Install through
`cybermp add` instead of copying files, so the lock file records the archive
integrity.

## License

No license is declared for this repository.
