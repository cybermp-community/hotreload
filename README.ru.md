# CyberMP hotreload

<p align="center"><a href="./README.md">English</a> | <a href="./README.ru.md">Русский</a></p>

Аддон для разработки ресурсов CyberMP: сохраняешь скрипт — работающий сервер
сразу перезагружает этот ресурс. Ресурс при этом узнаёт, что перезагрузка
горячая, и может сохранить состояние игроков вместо повторного спавна.

Работает только в разработке: если `NODE_ENV` не равен `development`, аддон
ничего не регистрирует.

## Что делает

- Ресурс подключается, выставив `hotreload = true` в своём `resource.toml`.
- Аддон наблюдает за файлами, которые называет манифест: `client_script`,
  `server_script`, `shared_script`. При изменении вызывается
  `mp.resources.restart(name)`.
- Наблюдается каталог ресурсов, а не сами файлы скриптов, поэтому
  `cybermp build`, заменяющий каталог ресурса, тоже перезагружает этот ресурс:
  пересобранные файлы приходят как обычное сохранение.
- Один перезапуск на изменение: события, пришедшие во время перезапуска,
  игнорируются, а неудачный перезапуск не оставляет ресурс заблокированным.
- Порядок загрузки не важен. Ресурсы, стартовавшие до аддона, подхватываются
  обходом при загрузке, поэтому аддон может стоять в `server.toml` где угодно.
- В контейнере (`IS_DOCKER=true`, как выставляет compose-файл шаблона проекта)
  наблюдатели переключаются на polling: события inotify через bind mount
  проходят ненадёжно.

## Установка

```sh
<pm> exec cybermp add @cybermp-community/hotreload
```

Команда зависит от менеджера пакетов проекта: `pnpm exec`, `npm exec`, `yarn`,
`bun x`. Аддон устанавливается готовым пакетом, поэтому в вашем проекте ничего
не собирается.

## Мягкая перезагрузка

Перезапуск — это stop и start: инициализация ресурса выполняется заново. Без
подсказки это обычно означает, что игроки считаются новыми подключениями и
получают повторный спавн. Аддон не может изменить то, как сервер перезапускает
ресурс, но он записывает факт перезагрузки, чтобы ресурс отличил горячий
перезапуск от холодного старта.

Состояние лежит в глобальной серверной meta под ключом `hotreload`, которым
владеет сервер, поэтому после перезапуска ресурса значение всё ещё читается.
Форма значения есть в пакете — импортируйте её, не объявляйте заново:

```ts
import type { HotreloadState } from '@cybermp-community/hotreload';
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

## Разработка

```sh
pnpm install
pnpm test          # юнит-тесты модулей manifest, registry и protocol
pnpm typecheck
pnpm run check     # контракт аддона и порядок в server.toml
pnpm run build     # пишет resources/hotreload
pnpm run types:build  # пересобирает types/generated из shared realm
pnpm download      # скачать серверные бинарники CyberMP
pnpm dev           # NODE_ENV=development — единственный режим, где аддон работает
```

`types/generated` закоммичен, поэтому `pack` не требует компилятора; релизный
workflow пересобирает каталог и падает, если результат отличается от коммита.

В репозитории есть `addons/soft-reload-probe` — отладочный аддон, который пишет
`flush` на своём stop и `hot`/`cold` при загрузке. Он выключен: уберите его из
`addons.disabled` в `cybermp.config.json`, пересоберите проект и измените его
собранный скрипт, чтобы увидеть протокол в работе:

```sh
pnpm run build && pnpm dev
# в другом терминале, после правки resources/soft-reload-probe/server.js:
#   [probe] flush 1
#   [probe] hot 1
```

## Лицензия

MIT. См. [LICENSE](./LICENSE).
