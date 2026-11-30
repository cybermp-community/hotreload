# @cybermp-community/hotreload

Аддон CyberMP для разработки ресурсов: сохраняешь скрипт — запущенный сервер
сразу перезагружает этот ресурс, без перезапуска сервера.

Работает только при `NODE_ENV=development`. В продакшене аддон ничего не
регистрирует.

## Установка

```sh
<pm> exec cybermp add @cybermp-community/hotreload
```

`<pm>` — менеджер пакетов проекта: `pnpm exec`, `npm exec`, `yarn`, `bun x`.
Аддон ставится готовым пакетом, внутри проекта ничего не собирается.

## Как ресурс подключается

Добавь строку в `resource.toml` самого ресурса:

```toml
hotreload = true
```

Аддон следит за скриптами, которые уже перечислены в манифесте, —
`client_script`, `server_script`, `shared_script` — и перезапускает ресурс через
`mp.resources.restart(name)`, когда один из них меняется. Наблюдается каталог
ресурсов, а не сам файл скрипта, поэтому `cybermp build`, заменяющий каталог
ресурса, тоже перезапускает ресурс. Один перезапуск на изменение. Ресурсы,
стартовавшие раньше аддона, тоже находятся, поэтому место в `server.toml` ни на
что не влияет. В контейнере (`IS_DOCKER=true`) он переходит на опрос файловой
системы.

## Мягкая перезагрузка

Перезапуск — это stop и start, поэтому инициализация ресурса выполняется заново.
Аддон записывает факт перезагрузки в глобальную серверную meta под ключом
`hotreload`, так что ресурс отличает горячий перезапуск от холодного старта и
может сохранить состояние игроков. Форма значения есть в пакете:

```ts
import type { HotreloadState } from '@cybermp-community/hotreload';

const me = mp.resources.getCurrentName();
const state = mp.meta.getGlobalMeta<HotreloadState>('hotreload');
const entry = state?.v === 1 ? (state.pending[me] ?? state.last[me]) : undefined;
const isHotReload = entry !== undefined && Date.now() - entry.at < state.windowMs;
```

`pending[me]` виден в `resourceStop` (сброс состояния), `last[me]` — при
следующей инициализации (восстановить вместо переспавна), а запись старше
`windowMs` перезагрузкой не считается.

## Лицензия

MIT.
