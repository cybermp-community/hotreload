# @cybermp-community/hotreload

A CyberMP addon for developing resources: save a script, and the running server
reloads that resource right away — no server restart.

It acts only when `NODE_ENV=development`. In production the addon registers
nothing.

## Install

```sh
<pm> exec cybermp add @cybermp-community/hotreload
```

`<pm>` is your project's package manager: `pnpm exec`, `npm exec`, `yarn`,
`bun x`. The addon installs as a prebuilt package; nothing is built inside your
project.

## How a resource opts in

Add one line to the resource's own `resource.toml`:

```toml
hotreload = true
```

The addon watches the scripts that manifest already names — `client_script`,
`server_script`, `shared_script` — and restarts the resource through
`mp.resources.restart(name)` when one of them changes. The watched path is the
resources directory, not the script file, so a `cybermp build` that replaces a
resource directory reloads the resource too. One restart per change, and the
addon finds resources that started before it, so its position in `server.toml`
does not matter. Inside a container (`IS_DOCKER=true`) it falls back to polling
watchers.

## Soft reload

A restart is a stop and a start, so the resource's initialization runs again.
The addon records the reload in server-global meta under the key `hotreload`, so
the resource can tell a hot restart from a cold boot and keep player state. The
package ships the shape:

```ts
import type { HotreloadState } from '@cybermp-community/hotreload';

const me = mp.resources.getCurrentName();
const state = mp.meta.getGlobalMeta<HotreloadState>('hotreload');
const entry = state?.v === 1 ? (state.pending[me] ?? state.last[me]) : undefined;
const isHotReload = entry !== undefined && Date.now() - entry.at < state.windowMs;
```

`pending[me]` is visible in `resourceStop` (flush state), `last[me]` in the next
initialization (rehydrate instead of respawning), and an entry older than
`windowMs` is not a reload.

## License

MIT.
