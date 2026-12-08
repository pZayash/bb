# Tasks: навигация BSL в Monaco file editor

## 1. BSL language и parser

- [x] 1.1 Создать `plugins/monaco-editor/lib/bsl-language.fork.ts` с
  `registerBslLanguage(monaco)`: language id `bsl`, Monarch tokenizer,
  language configuration (comments/brackets/quotes/folding). Покрыть
  Russian/English keywords, identifiers с `Ёё`, comments `//`, strings,
  annotations `&`, preprocessor `#`.
- [x] 1.2 В `plugins/monaco-editor/lib/languages.ts` добавить
  `bsl: "bsl"` в `LANGUAGE_BY_EXTENSION` с маркером
  `// bb-fork(bsl-nav): open BSL in Monaco`. Не менять сборку
  `CLAIMED_EXTENSIONS` — она уже derive'ится из карты.
- [x] 1.3 В `plugins/monaco-editor/monaco-bundle/editor.js` импортировать
  Monaco API как namespace, импортировать `registerBslLanguage` из
  `../lib/bsl-language.fork` и вызвать его. Сохранить существующий
  `export * as monaco` и `import "monaco-editor/editor/editor.main.js"`;
  добавки пометить `bb-fork(bsl-nav)`.
- [x] 1.4 Создать `plugins/monaco-editor/lib/bsl-navigation.fork.ts`:
  types `BslDefinition`, `BslMethodIndex`, `BslModuleIndex`; функции
  `parseBslModule`, `resolveBslInModule`, `extractDottedQualifiers`,
  `candidateBslModulePaths`, `findBslDefinitionInText`.
- [x] 1.5 В `parseBslModule` реализовать lexical sanitize comments/strings
  с сохранением offsets/newlines, method index с multiline balanced
  parameter list, `Перем/Var` declarations до `;`, module/local split,
  first assignment index внутри методов.
- [x] 1.6 В `resolveBslInModule` реализовать порядок resolution:
  parameter → local `Перем` → implicit assignment → module `Перем` →
  procedure/function текущего файла; case-insensitive Cyrillic-safe.
- [x] 1.7 В `candidateBslModulePaths` реализовать Configurator roots
  (`conf`, `cfe.xml/<extension>` + fallback `conf`), EDT root `src`,
  rootless metadata layouts, common-module paths и metadata folder map для
  manager modules. Дедуплицировать candidates.

## 2. Server RPC

- [x] 2.1 Создать `plugins/monaco-editor/lib/bsl-resolution.server.fork.ts`:
  zod input/output schemas и exported contract fragment для RPC
  `bslDefinition` по design.md.
- [x] 2.2 В том же файле реализовать `resolveBslDefinitionRequest`:
  построить candidates через `candidateBslModulePaths`, для каждого вызвать
  injected `resolveTarget` и `read`, пропускать missing/unreadable/binary/
  too-large files, parsing через `findBslDefinitionInText`, вернуть первый
  found с content до 1 MiB.
- [x] 2.3 В `plugins/monaco-editor/server.ts` добавить минимальный seam:
  import contract/helper, одну строку `bslDefinition` в `rpcContract`,
  handler существующими `resolveTarget` и `bb.sdk.files.read`. Все добавки
  пометить `bb-fork(bsl-nav)`.

## 3. Monaco provider и app wiring

- [x] 3.1 Создать `plugins/monaco-editor/lib/bsl-monaco.fork.ts` с
  `attachBslNavigation`: one-time definition provider, context registry по
  `model.id`, same-file resolution, dotted RPC resolution, stable bounded
  custom URI target cache, optional Peek model из returned content.
- [x] 3.2 В `bsl-monaco.fork.ts` реализовать one-time
  `monaco.editor.registerEditorOpener` для scheme `bb-bsl-definition`:
  editor→context через WeakMap, построение `experimental_openFilePreview`
  target для workspace/thread-storage source, location line/column,
  `opener: "monaco"`; unsupported source возвращает `false`.
- [x] 3.3 В `plugins/monaco-editor/app.tsx` импортировать `useBbNavigate`
  и `attachBslNavigation`, вызвать `const navigate = useBbNavigate()`.
- [x] 3.4 В `app.tsx` после `monaco.editor.create` вызвать
  `attachBslNavigation` только когда `languageForPath(activePath) === "bsl"`;
  сохранить returned disposable в local variable и вызвать `dispose()` в
  cleanup перед dispose editor/model. Добавки пометить `bb-fork(bsl-nav)`.

## 4. Тесты

- [x] 4.1 Расширить `plugins/monaco-editor/lib/languages.test.ts`:
  `.bsl` входит в `CLAIMED_EXTENSIONS`, `languageForPath("x/Module.bsl")`
  возвращает `bsl`, uppercase `.BSL` тоже работает.
- [x] 4.2 Создать `plugins/monaco-editor/lib/bsl-navigation.fork.test.ts`:
  Russian function declaration, English `Function`, case-insensitive lookup,
  multiline parameters с `Знач`, local/module `Перем`, implicit assignment,
  игнор declarations в comments/strings, dotted qualifiers для
  `Справочники.Номенклатура.Метод`.
- [x] 4.3 В `bsl-navigation.fork.test.ts` покрыть candidate paths:
  `conf` common module, `cfe.xml/<extension>` first + `conf` fallback,
  Catalog manager module Configurator, EDT `src` common module.
- [x] 4.4 Расширить `plugins/monaco-editor/server.test.ts` или создать
  `bsl-resolution.server.fork.test.ts`: fake `read` по candidate paths,
  found method line/column/content, missing candidates skip, zod reject
  qualifier `../x`.
- [x] 4.5 Добавить focused test для exported pure helpers из
  `bsl-monaco.fork.ts` (URI target cache и/или source→live-target mapping),
  не требуя real Monaco.
- [x] 4.6 Прогнать `pnpm exec turbo run test --filter=bb-plugin-monaco-editor`.
- [x] 4.7 Прогнать `pnpm exec turbo run typecheck --filter=bb-plugin-monaco-editor`.
- [x] 4.8 Прогнать `pnpm --filter bb-plugin-monaco-editor build:monaco` и
  убедиться, что stage-assets check видит language `bsl` в bundle.
