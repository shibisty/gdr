# Архитектура gdr

## Слои

1. **Контейнер** (кадры файла): `HLDEMO` — заголовок 544 байта + каталог (LOADING, PLAYBACK), кадры `type u8, time f32, frame i32`;
   `HL2DEMO` — заголовок 1072 байта, кадры `cmd u8, tick i32 [, slot u8]`; `PBDEMS2` — `varint cmd, varint tick, varint size`, бит 64 — snappy.
2. **Сетевые сообщения**: GoldSrc — svc_* без длины (размер каждого известен парсеру), Source 1 CS:GO — `varint type, varint size, protobuf`,
   Source 2 — `ubitvar type, varint size, protobuf` в битовом потоке.
3. **Состояние**: string tables (userinfo, instancebaseline), классы/таблицы, сущности с дельтами, события.
4. **Игра** — отдельный пакет на каждую игру (`@gdrjs/cs16`, `css`, `csgo`, `cs2`, `quake3`, `quakelive`): что из сущностей и событий
   важно для игры — позиции, жизнь, команда, оружие, раунды. Подключается к движку через интерфейс `GoldSrcGame` / `Source1Game` /
   `Source2Game` / `IdTech3Game`. Движок без игр даёт игроков, позиции и заголовок. `@gdrjs/all` собирает движки со всеми играми.
   Общие для CS вещи — `@gdrjs/cstrike`. Quake и Quake II — движок и игра в одном пакете (формат у каждой игры свой).
5. **ReplayBuilder** (`@gdrjs/core`) — единая модель: игроки, треки с фиксированной частотой, события, раунды, счёт.

## Гранаты, предметы, инвентарь (`Replay.grenades`, `items`, `inventory`)

- `ReplayBuilder.projectile(key, kind, thrower, x, y, z)` — каждый тик для каждой летящей гранаты; путь хранится как `t,x,y,z` (до 64 точек/с),
  `t0` — бросок, `t1` — последнее движение (приземление/разрыв), `tEnd` — исчезновение сущности. `grenadeEffect()` — окно эффекта, если его
  даёт отдельная сущность (облако `ParticleSmokeGrenade` в CS:S). `grenadeAt(g, t)` — позиция на пути.
- `groundItem(key, name, pos)` / `groundItemGone(key)` — оружие на земле (запись от падения до подбора; движение первые 3 с — тот же предмет).
- `inventory(id, items)` — полный набор (граната — по штуке на каждую), пишется только при изменении; `inventoryAt(rep, id, t)`.
- Тяжёлая работа (инвентарь, предметы) — только в точках выборки (`due(t)`), снаряды — каждый тик.
- Источники: CS:GO / CS:S — сущности оружия по `m_hOwner` (виден всем, в отличие от `m_hMyWeapons` в local data CS:S), вторая флешка —
  `m_iAmmo[тип]` по `m_iPrimaryAmmoType` оружия; снаряды `CBaseCSGrenadeProjectile` (HE/флешка — по модели), `CSmokeGrenadeProjectile`,
  `CMolotovProjectile`, `CDecoyProjectile`; позиция в CS:GO — ячейка `m_cellX..Z` × `1 << m_cellbits` − 16384 + `m_vecOrigin`.
  CS2 — `m_hOwnerEntity` оружия → пешка → контроллер, вторая флешка — `m_pWeaponServices.m_iAmmo[14]`, классы `C*Projectile`.
  CS 1.6 — сущности `models/w_*.mdl`: летящая граната имеет MOVETYPE_BOUNCE (10) и `owner`, лежащее оружие — MOVETYPE_TOSS (6).
- Массивы в описаниях наблюдаемых полей: `"m_iAmmo.#"` → ключи `ammo0…` (Source 1 — `m_iAmmo.000…`, Source 2 — элементы векторов).
- Время облака: CS:GO ~18 с (снаряд живёт столько же), CS:S ~27,5 с (сущность облака), CS2 ~21 с, 1.6 ~19 с; в CS:S 2008 нет событий
  `*_detonate` — разрывы вьюер берёт из снарядов.

## Выстрелы (`type: 'shot'`, для звуков)

- CS:GO / CS2 / CS:S — игровое событие `weapon_fire` (кроме гранат и C4), с позицией стрелка; `m4a1` + `silenced` → `m4a1_s`.
- CS 1.6 — клиентские события `svc_event`: индекс → `events/<оружие>.sc` (ресурсы типа 5), стрелок — `entindex` аргументов
  или сущность на месте `packet index` в текущем пакете (по возрастанию номеров). `svc_sound` с `weapons/*-1.wav` — тоже выстрел.
- В CS:S 2008 SourceTV не передаёт `weapon_fire`.

## GoldSrc

- Дельты: описания полей приходят в `svc_deltadescription`, сами описания закодированы встроенной таблицей `delta_description_t`
  (`META_DELTA`). Типы DT_BYTE/SHORT/INTEGER/FLOAT/ANGLE/TIMEWINDOW/STRING, знак — бит + модуль, деление на premultiply.
- `svc_packetentities` (полный) и `svc_deltapacketentities` (относительно кадра `delta_sequence`): заголовок сущности как в
  `SV_WriteDeltaHeader` (rehlds): бит «+1», абсолютный номер 11 бит / приращение 6 бит, custom, instanced baseline (6 бит),
  «offset» — база из предыдущей сущности этого же пакета. Снимки кадров хранятся по `incoming_sequence & 0xFF`.
- Демки HLTV: сервер шлёт прокси `svc_clientdata` **без тела** (`hltvRecorder`). Демки протоколов 47 и 48.
- CS 1.6 (`games/cs16.ts`): DeathMsg, TeamInfo, ScoreAttrib (мёртв/бомба), TeamScore, TextMsg/SendAudio (итог раунда), RoundTime
  (начало раунда / конец закупки), BombDrop/BombPickup, SayText. Оружие — по модели `p_*.mdl` из `svc_resourcelist`.

## Source 1 (CS:GO)

- `dem_datatables`: send tables (protobuf `CSVCMsg_SendTable`) + список server classes; уплощение пропов (excludes, collapsible,
  сортировка по приоритету, ChangesOften = 64) — `sendtables.ts`; декодеры значений — `props.ts`.
- Индексы изменённых пропов — «new way» CS:GO, конец — 0xFFF. Базовые значения — `instancebaseline`.
- Игроки: сущность `slot + 1`, `userinfo` (big-endian `player_info_t`); позиция `cslocaldata`/`csnonlocaldata.m_vecOrigin` —
  обе пишутся в один ключ, побеждает последнее присланное (GOTV присылает «local» всем).

## Source 2 (CS2)

- Сериализаторы из `CSVCMsg_FlattenedSerializer`; имя поля = `send_node` + `var_name` (например
  `CBodyComponent.m_skeletonInstance.m_vecOrigin.m_cellX`). Категории полей как в demoparser: указатель, вектор (в т.ч. всё с
  сериализатором), массив, значение.
- Пути полей: 40 операций, Хаффман-таблица на 17 бит (`fieldpath.ts`). Значения — `fields.ts` (квантованные float с флагами
  ROUNDDOWN/ROUNDUP/ENCODE_ZERO/ENCODE_INTEGERS, qangle_precise, fixed64…).
- `serialized_entities` (смещения) позволяют пропускать неинтересные классы целиком — так и сделано.
- Позиция игрока: `cell * 512 − 16384 + vec`. `userid` событий = слот, контроллер = сущность `слот + 1`.

## Source 1, старые ветки (`legacy.ts`)

- Сообщения — битовый поток, тип 6 бит (5 при сетевом протоколе ≤ 14); списки сообщений: 2004 (≤ 7), старый (8–23), SteamPipe (24, + CmdKeyValues).
- `dem_datatables` без protobuf: таблица = бит «есть», бит needsDecoder, имя, число пропов (10 бит), проп = тип (5), имя, флаги (16),
  dtName / число элементов (10) / low, high, bits (7). Флаги — `FLAGS_OLD` (ChangesOften = бит 10, Collapsible = 12, CoordMP = 13–15);
  у целых бит SPROP_NORMAL означает varint (TF2 и CS:S после обновления 2025 г.). Приоритетов нет — всем 128, ChangesOften вперёд.
- Сущности: индекс — UBitVar с 2-битным селектором (4/8/12/32 бит), пропы **чередуются**: бит «есть», дельта индекса (UBitVar), значение.
  После дельта-пакета — явные удаления (бит + 11 бит).
- String tables: длина данных — 20 бит или varint (новая ветка TF2) — выбирается по первой таблице; сжатие — «LZSS» или «SNAP».
- Часы повтора начинаются с `dem_synctick`/первого `dem_packet`: в кадрах подключения тики сервера.
- Движок 2004–2008 (сетевой протокол ≤ 7: HL2, CS:S до перехода на Orange Box в 2010):
  флаги пропов 13 бит, число пропов 9 бит; `net_Tick` — только тик (32 бит); `svc_VoiceData` — клиент 8 бит + длина 16;
  `svc_UpdateStringTable` — длина данных 16 бит (не 20), длина userdata в записях — 12 бит (не 14);
  **индексы сущностей и пропов — Elias-gamma-подобный код**: z нулей, единица, затем z младших бит (LSB вперёд),
  шаг = `(1 << z) | bits` (1 → «1», 2 → «010», 3 → «011»); так в дельтах сущностей, в пропах и в instancebaseline.
  Порядок плоских пропов — как в Orange Box (ChangesOften вперёд). Выведено по битам из демки 2008 г. — UntitledParser этот формат не разбирает.

## id Tech

- **Quake** (`@gdrjs/quake`): `.dem` = строка CD-трека до `\n`, блоки `i32 длина, 3×f32 углы записывающего, сообщения`. Блок = кадр
  сервера; сущности, которых нет в кадре, — вне видимости. Обновление сущности — относительно baseline, а не прошлого кадра.
  Протоколы 15 / 666 (FitzQuake: U_EXTEND, SU_EXTEND, svc 37–44) / 999 (RMQ: флаги координат). Текст — набор символов Quake
  (старший бит — цвет). Убийства — из некрологов `svc_print` (bprint шлёт строку кусками — склеиваем до `\n`), таблицы фраз и общий
  поиск второго имени в строке — `readObituary` в core. Команды в CTF/teamplay — цвет штанов (4 красные, 13 синие).
- **Quake II** (`@gdrjs/quake2`): `.dm2` = блоки `i32 длина, сообщения`, −1 — конец. `svc_frame` → `svc_playerinfo` → `svc_packetentities`,
  дельта от кадра `deltaframe` (или baseline); 10 кадров/с. Протокол 26 без `suppressCount`; 31/32/34 одинаковы. Имена — configstring
  `CS_PLAYERSKINS + слот`. Выстрелы — `svc_muzzleflash`. Re-release (2022) не читается: публичного описания нет.
- **id Tech 3** (`@gdrjs/idtech3`): блоки `i32 seq, i32 длина, сообщение` в фиксированном коде Хаффмана (дерево `huffman.c` после
  `msg_hData` — выгружено из оригинального C в таблицу). Поля сущностей/playerState — по таблицам протокола (Q3 66–68, QL 73/90/91,
  из wolfcamql). События: временные сущности `eType ≥ ET_EVENTS` (новые в снимке), `event` у игроков, события `ps.events` самого
  записывающего. Убийства — `EV_OBITUARY` (otherEntityNum — жертва, otherEntityNum2 — убийца, eventParm — MOD). Номера событий, MOD,
  оружия и configstring'ов — в игровых модулях (Q3: obituary 60, CS_PLAYERS 544; QL: 57, 529; Team Arena сдвигает MOD).
