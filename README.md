# CyberMP hotreload

<p align="center"><a href="./README.md">English</a> | <a href="./README.ru.md">Русский</a></p>

An addon for developing CyberMP resources: save a script, and the running server
reloads that resource right away. It also tells the resource that the reload was
a hot one, so it can keep player state instead of respawning everyone.

It only acts in development: with `NODE_ENV` set to anything but `development`
the addon registers nothing.

## What it does

- A resource opts in by setting `hotreload = true` in its own `resource.toml`.
- The addon watches the files that manifest names — `client_script`,
  `server_script`, `shared_script` — and restarts the resource through
  `mp.resources.restart(name)` when one of them changes.
- It watches the resources directory, not the script files themselves, so a
  `cybermp build` that replaces a resource directory still reloads that
  resource: the rebuilt files are reported like any other save.
- One restart per change: changes that arrive while a restart is running are
  ignored, and a restart that fails does not leave the resource stuck.
- Load order does not matter. A resource that started before the addon is picked
  up by a boot sweep, so the addon can sit anywhere in `server.toml`.
- Inside a container (`IS_DOCKER=true`, as the project template's compose file
  sets) watchers switch to polling, because inotify events do not cross a bind
  mount reliably.

## Install

```sh
<pm> exec cybermp add @cybermp-community/hotreload
```

Use the command your project's package manager provides: `pnpm exec`,
`npm exec`, `yarn`, `bun x`. The addon is installed as a prebuilt package, so
nothing is built inside your project.

## Soft reload

A restart is a stop and a start: the resource's own initialization runs again.
Without help, that usually means players are treated as new connections and get
respawned. The addon cannot change how the server restarts a resource, but it
records the reload so the resource can tell a hot restart from a cold boot.

The state lives in server-global meta under the key `hotreload`, owned by the
server and therefore still readable after the resource restarts. The package
ships the shape, so import it instead of re-declaring it:

```ts
import type { HotreloadState } from '@cybermp-community/hotreload';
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

## Development

```sh
pnpm install
pnpm test          # unit tests of the manifest, registry and protocol modules
pnpm typecheck
pnpm run check     # addon contract and server.toml order
pnpm run build     # writes resources/hotreload
pnpm run types:build  # regenerates types/generated from the shared realm
pnpm download      # fetch the CyberMP server binaries
pnpm dev           # NODE_ENV=development, the only mode where the addon acts
```

`types/generated` is committed, so `pack` needs no compiler; the release workflow
regenerates it and fails if the result differs from the committed files.

The repository also contains `addons/soft-reload-probe`, a development addon that
logs `flush` on its own stop and `hot`/`cold` on boot. It is disabled by default;
remove it from `addons.disabled` in `cybermp.config.json`, rebuild, and edit its
built script to watch the protocol work:

```sh
pnpm run build && pnpm dev
# in another terminal, after editing resources/soft-reload-probe/server.js:
#   [probe] flush 1
#   [probe] hot 1
```

## License

MIT. See [LICENSE](./LICENSE).
