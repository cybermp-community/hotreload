# CyberMP hotreload

<p align="center"><a href="./README.md">English</a> | <a href="./README.ru.md">Русский</a></p>

Серверный ресурс, который перезапускает другие ресурсы при изменении их файлов
и сообщает им, что перезапуск был горячим, — чтобы те сохранили состояние игроков
вместо повторного спавна.

Работает только в разработке: если `NODE_ENV` не равен `development`, ресурс
ничего не регистрирует.

## Что делает

- Ресурс подключается, выставив `hotreload = true` в своём `resource.toml`.
- Аддон наблюдает за файлами, которые называет манифест: `client_script`,
  `server_script`, `shared_script`. При изменении вызывается
  `mp.resources.restart(name)`.
- Один перезапуск на изменение: события, пришедшие во время перезапуска,
  игнорируются, а неудачный перезапуск не оставляет ресурс заблокированным.
- Порядок загрузки не важен. Ресурсы, стартовавшие до аддона, подхватываются
  обходом при загрузке, поэтому `cybermp add` может поставить аддон в любое место.
- В контейнере (`IS_DOCKER=true`, как выставляет compose-файл шаблона проекта)
  наблюдатели переключаются на polling: события inotify через bind mount
  проходят ненадёжно.

## Установка

```sh
pnpm exec cybermp add gh:<owner>/<repo>@v1.0.0
```

`<owner>/<repo>` — этот репозиторий на GitHub. Аддон поставляется готовым
архивом релиза, поэтому в вашем проекте ничего не собирается.

## Мягкая перезагрузка

Перезапуск — это stop и start: инициализация ресурса выполняется заново. Без
подсказки это обычно означает, что игроки считаются новыми подключениями и
получают повторный спавн. Аддон не может изменить то, как сервер перезапускает
ресурс, но он записывает факт перезагрузки, чтобы ресурс отличил горячий
перезапуск от холодного старта.

Состояние лежит в глобальной серверной meta под ключом `hotreload`. Владелец
ключа — сервер, поэтому после перезапуска ресурса значение всё ещё читается:

```ts
interface HotreloadState {
  v: 1;
  windowMs: number;                                    // 10_000
  pending: Record<string, { seq: number; at: number }>; // перезапуск запущен
  last: Record<string, { seq: number; at: number }>;    // перезапуск завершён
}
```

Чтение в своём ресурсе:

```ts
const me = mp.resources.getCurrentName();
const state = mp.meta.getGlobalMeta<HotreloadState>('hotreload');
const entry = state?.v === 1 ? (state.pending[me] ?? state.last[me]) : undefined;
const isHotReload = entry !== undefined && Date.now() - entry.at < state.windowMs;
```

- `pending[me]` пишется до вызова `restart`, поэтому обработчик `resourceStop`
  вашего ресурса успевает увидеть запись и сохранить состояние.
- После перезапуска `anyServerResourceStart` переносит запись в `last[me]` с тем
  же `seq`, так что инициализация тоже её видит — независимо от того, что
  выполнилось раньше.
- Проверяйте время. Запись старше `windowMs` перезагрузкой не считается.

Минимальный рецепт мягкой перезагрузки:

```ts
const me = mp.resources.getCurrentName();
const hot = isHotReload(me);          // хелпер выше

if (hot) {
  for (const player of mp.players.toArray()) restorePlayer(player); // без спавна
} else {
  // первый запуск сервера: обычная инициализация
}

mp.events.on('resourceStop', () => {
  if (!isHotReload(me)) return;
  for (const player of mp.players.toArray()) savePlayer(player);
});
```

Если сборка сервера предоставляет `mp.exports` для серверных ресурсов, аддон
дополнительно регистрирует `mp.exports.hotreload.wasHotRestart(name)` и
`mp.exports.hotreload.reloadInfo(name)` с той же логикой. Поддерживаемый
контракт — ключ meta; экспорты — удобство, и в `@cybermp/server-types` они не
объявлены, поэтому считать их опциональными:

```ts
const viaExports = mp.exports?.hotreload?.wasHotRestart?.(me);
```

## Разработка

```sh
pnpm install
pnpm test          # юнит-тесты модулей manifest, registry и protocol
pnpm typecheck
pnpm run check     # контракт аддона и порядок в server.toml
pnpm run build     # пишет resources/hotreload
pnpm download      # скачать серверные бинарники CyberMP
pnpm dev           # NODE_ENV=development — единственный режим, где аддон работает
```

В репозитории есть `addons/soft-reload-probe` — отладочный аддон, который пишет
`flush` на своём stop и `hot`/`cold` при загрузке. Он выключен: уберите его из
`addons.disabled` в `cybermp.config.json`, пересоберите проект и измените его
собранный скрипт, чтобы увидеть протокол в работе:

```sh
pnpm run build && pnpm dev
# в другом терминале, после правки resources/soft-reload-probe/server.js:
#   [probe] flush 1
#   [probe] hot 1
#   [probe] wrapper true
```

## Релиз

Версия аддона живёт в `addons/hotreload/package.json` и в
`addons/hotreload/resource.toml`; тег должен быть `v<версия>`.

1. Поднять обе версии одним коммитом.
2. `node scripts/check-version.mjs` — проверяет, что файлы согласованы.
3. Поставить тег и запушить: `git tag vX.Y.Z && git push origin vX.Y.Z`.
   Workflow прогоняет тесты, собирает аддон, формирует `hotreload.zip` с
   `package.json`, `resource.toml` и `server.js` в корне архива и создаёт
   черновик релиза.
4. Опубликовать черновик.

## Переход со старых версий

Имя ресурса не изменилось (`hotreload`), поэтому запись в `server.toml`
остаётся прежней. Что изменилось: серверный скрипт переехал с
`server/dist/index.js` на `server.js`, а архив теперь содержит маркер
`package.json`. Ставьте через `cybermp add`, а не копированием файлов, — тогда
lock-файл зафиксирует целостность архива.

## Лицензия

Лицензия в этом репозитории не задана.
