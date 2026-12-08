# Design: навигация BSL в Monaco file editor

## Решение

Статический resolver внутри существующего Monaco file editor. Language
server не нужен: объявления методов и переменных в BSL имеют простой
синтаксис, а cross-file dotted references в XML-выгрузке 1С ведут в
предсказуемые файлы. Это закрывает основной сценарий чтения кода без
внешнего процесса, workspace index и remote runtime complications.

Почему не language server: `bsl-language-server` требует внешнего binary,
конфигурации проекта, запуска на host machine и индексации большой
конфигурации. Для MVP это тяжелее задачи на порядок. Почему не global
index: реальный probe `bb file paths` по большой выгрузке уже упирался в
timeout/10k truncation. Resolver читает только несколько candidate files
по deterministic layout.

## Детали

### 1. Открытие `.bsl` и язык

Новый fork-owned модуль `plugins/monaco-editor/lib/bsl-language.fork.ts`:

- `registerBslLanguage(monaco)` регистрирует language id `bsl`.
- Monarch tokenizer: Russian/English keywords (`Процедура/Procedure`,
  `Функция/Function`, `Перем/Var`, управляющие конструкции), identifiers
  с кириллицей и `Ёё`, comments `//`, strings с doubled quotes, annotations
  `&НаКлиенте`, preprocessor `#Область`, numbers, operators.
- Language configuration: line comment `//`, brackets `()[]`, pairs quotes,
  folding markers `#Область`/`#КонецОбласти`.
- Query highlighting внутри strings не входит.

Upstream seam `plugins/monaco-editor/lib/languages.ts`: добавить
`bsl: "bsl"` с маркером `bb-fork(bsl-nav)`. После этого
`CLAIMED_EXTENSIONS` автоматически включает `bsl`, потому что он
собирается из карты.

Upstream seam `plugins/monaco-editor/monaco-bundle/editor.js`: импортировать
`registerBslLanguage` и вызвать его для Monaco API. Регистрация в bundle,
а не runtime loader, потому что `scripts/stage-assets.mjs` проверяет, что
каждый non-plaintext language из `CLAIMED_EXTENSIONS` присутствует в
собранном editor bundle. Текущий bundle уже содержит
`registerEditorOpener`, `registerDefinitionProvider`, find widget и go-to
definition contributions — проверено по `dist/monaco/editor.js`.

### 2. Pure parser/resolver

Новый fork-owned модуль `plugins/monaco-editor/lib/bsl-navigation.fork.ts`,
без Monaco и Node dependencies, чтобы использоваться и client, и server:

- `parseBslModule(text)` → index модуля:
  - methods: kind (`procedure|function`), name, declaration range,
    parameters, exported flag, end line;
  - module variables;
  - local variables;
  - first assignments для неявных локальных переменных.
- Перед parsing текст проходит lexical sanitize с сохранением offsets:
  comments и string contents заменяются пробелами, переводы строк сохраняются.
  Это убирает ложные method declarations в комментариях и строках.
- Method start regex многоязычный и case-insensitive:
  `(Асинх|Async)? (Процедура|Procedure|Функция|Function) <identifier>(`.
  Параметры читаются до balanced closing `)` даже через переводы строк;
  каждый параметр извлекается из top-level comma parts с optional
  `Знач/Val` и default value.
- `Перем/Var` читается до `;`, допускает comma-list и `Экспорт/Export`.
  Placement по method ranges разделяет module/local variables.
- Неявная переменная: если в методе нет параметра или `Перем` с этим
  именем, resolver ищет первое line-start unqualified assignment
  `<identifier> =` внутри текущего метода. Это intentionally limited
  heuristic; property assignments (`obj.x =`) не считаются.
- `resolveBslInModule(index, name, line)`:
  1. parameter/local variable текущего метода;
  2. implicit assignment в текущем методе;
  3. module variable;
  4. procedure/function текущего модуля.
  Сравнение имён case-insensitive.
- `extractDottedQualifiers(linePrefix)` возвращает qualifiers перед словом:
  для `Справочники.Номенклатура.Метод` при курсоре на `Метод` —
  `["Справочники", "Номенклатура"]`.
- `candidateBslModulePaths(currentPath, qualifiers)` строит deterministic
  candidates без scan:
  - current file under `conf/` → Configurator root `conf`;
  - under `cfe.xml/<extension>/` → current extension root first, then `conf`
    fallback;
  - under `src/` → EDT root `src`;
  - rootless XML/EDT layouts поддерживаются только когда текущий path уже
    начинается с metadata directory.
  - one qualifier `X` → common module:
    Configurator `<root>/CommonModules/X/Ext/Module.bsl`;
    EDT `<root>/CommonModules/X/Module.bsl`;
  - two qualifiers `Type.Object` → manager module через metadata folder map:
    `Справочники/Catalogs → Catalogs`, `Документы/Documents → Documents`,
    `Обработки/DataProcessors`, `Отчеты/Reports`, registers, charts,
    business processes, tasks;
    Configurator `<root>/<Folder>/<Object>/Ext/ManagerModule.bsl`;
    EDT `<root>/<Folder>/<Object>/ManagerModule.bsl`.
  - object module methods не resolving через metadata namespace: для dotted
    static calls целевым является manager module.
- Export flag parsing сохраняется, но resolver не фильтрует non-exported
  symbols: navigation помогает читать код даже когда вызов сам по себе
  невалиден.

### 3. Server RPC resolution

Новый fork-owned модуль
`plugins/monaco-editor/lib/bsl-resolution.server.fork.ts`:

- zod schemas и contract fragment для RPC `bslDefinition`.
- Input: `{ source, path, qualifiers, name }`; `qualifiers` max 4,
  identifier regex только letters/digits/underscore/Cyrillic. Это boundary
  validation против path traversal — никаких `.`/`\`/`/` в qualifier.
- Output union:
  - `{ kind: "found", path, line, column, endColumn, content }`;
  - `{ kind: "not-found" }`.
- `content` — полный target file только до 1 MiB, иначе `null`. Он нужен
  Monaco Peek model; direct jump работает и без него.
- Resolver перебирает `candidateBslModulePaths`, вызывает существующий
  `resolveTarget(source, candidate)` и `bb.sdk.files.read`. Missing file —
  catch и next candidate. Нечитаемые/binary/too-large files пропускаются.
  Первый файл, где parser находит method или module variable с именем,
  становится результатом. Полного scan нет.

Upstream seam `plugins/monaco-editor/server.ts` держится минимальным:
импорт contract fragment/helper, одна строка `bslDefinition` в
`rpcContract`, один handler, который передаёт существующие `resolveTarget`
и `bb.sdk.files.read`. Логика остаётся в fork-owned файле.

### 4. Monaco definition provider и navigation

Новый fork-owned модуль `plugins/monaco-editor/lib/bsl-monaco.fork.ts`:

- `attachBslNavigation({ monaco, editor, rpc, source, path, navigate })`
  вызывается только для `languageForPath(activePath) === "bsl"`.
- Один global `registerDefinitionProvider("bsl")`; contexts хранятся по
  `model.id` в Map. Attach добавляет context, dispose удаляет.
- Same-file resolution читает актуальный `model.getValue()` — unsaved
  edits в текущем файле учитываются.
- Dotted resolution вызывает RPC `bslDefinition`. Если found:
  - создаёт stable custom URI scheme `bb-bsl-definition` через bounded
    target cache (max ~100 distinct targets);
  - при наличии `content` создаёт/обновляет Monaco model на этом URI с
    language `bsl`, чтобы Peek Definition мог показать target;
  - возвращает `Location` с URI и declaration range.
- Один global `monaco.editor.registerEditorOpener` перехватывает custom
  URI. Для editor instance находится context через WeakMap. Opener вызывает
  `navigate.experimental_openFilePreview` с:
  - workspace source → `{ kind: "workspace", environmentId, path }`;
  - thread-storage source → `{ kind: "thread-storage", threadId, path }`;
  - `location` из selection или declaration line/column;
  - `opener: "monaco"`.
- Host source и project-only workspace source без environmentId возвращают
  `false` — осознанный MVP потолок, а не silent wrong-open.
- Cross-file content reflects disk state, не unsaved edits другого Monaco
  tab. Это документированный потолок static MVP.

Upstream seam `plugins/monaco-editor/app.tsx` минимален: import
`useBbNavigate` и `attachBslNavigation`, один hook `const navigate =
useBbNavigate()`, attach после `monaco.editor.create`, dispose в cleanup
effect. Всё с маркером `bb-fork(bsl-nav)` и без переписывания upstream logic.

### 5. UX и границы

- `.bsl` становится editable Monaco file. Это желаемое следствие выбора
  opener, не побочный bug.
- Monaco Ctrl+F покрывает весь file model. Это исправляет исходный pain
  case без отдельной search implementation.
- F12/Ctrl+Click/Go to Definition используют standard Monaco provider.
  Peek для same-file работает обычным путём; для cross-file поддерживается
  через предсозданную model, когда content ≤1 MiB. Если content `null`,
  direct jump остаётся, но Peek может не открыться.
- Multiple definitions не строятся специально: resolver возвращает первый
  deterministic candidate. Для repeated candidates цикл F12 не требуется
  в MVP.

## Растворение

- Поведение BSL language/navigation → fork-owned `bsl-*.fork.ts` modules;
  upstream seams помечены `bb-fork(bsl-nav)`.
- Parser/layout limitations и unsupported sources → этот design.md и
  operator-checklist.md; в коде комментарии запрещены, кроме fork markers.
- Ручная проверка реального pain case → operator-checklist.md.
- ADR не нужен: изменение локализовано в одном plugin и откатывается
  небольшим набором fork files/seams.

## Риски

- Monarch grammar — базовая, не полная грамматика `bsl_console`; возможны
  imperfect colors в query strings. Приемлемо: цель — navigation, не IDE
  completeness.
- Static parser может ошибиться на необычной многострочной строке или
  комментарии. Lexical sanitize снижает риск, но это не полный parser.
- Candidate layout может не совпасть с нестандартным repo layout. Это
  сознательная замена global index; нестандартный layout даёт no definition,
  не wrong definition.
- Multiple editors одновременно: global provider должен различать contexts
  по `model.id`, opener — по editor instance в WeakMap.
- Remote file reads медленнее локальных. Число reads маленькое и
  deterministic; timeout/cancellation отдельно не реализуем.
- Custom URI model cache может держать до ~100 target models. Это bounded
  memory trade для Peek; distinct `.bsl` modules обычно малы.
