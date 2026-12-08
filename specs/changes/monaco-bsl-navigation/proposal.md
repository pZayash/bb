# Навигация BSL в Monaco file editor

## Проблема

При чтении BSL-выгрузки 1С в bb файл `.bsl` открывается встроенным
read-only preview, потому что Monaco file editor не заявляет расширение
`bsl`. Preview виртуализирует строки через `@pierre/diffs`; браузерный
Ctrl+F ищет только по отрисованному DOM. Поэтому поиск пропускает
определение метода в невидимой части файла. В треде
`thr_qaajfm2j67` вызов `ФизЛицо_ФИО` был на строке 1097, а определение —
в том же файле на строке 1669, но браузерный поиск его не находил.

Даже после открытия файла в Monaco нет перехода к определению метода или
переменной: Monaco plugin не имеет language server и language intelligence.

## Цель

После реализации:

- `.bsl` по умолчанию открывается в Monaco editor, где Ctrl+F ищет по
  полной текстовой модели файла, а не по виртуализированному DOM.
- BSL имеет базовую syntax-подсветку, comments/brackets/folding.
- Стандартный Monaco `Go to Definition` (F12, Ctrl+Click, context menu)
  разрешает:
  - процедуры и функции текущего модуля;
  - параметры метода, включая многострочные сигнатуры;
  - явные `Перем`/`Var` в методе и модуле;
  - неявные локальные переменные к первому присваиванию внутри текущего
    метода;
  - dotted references вида `ОбщийМодуль.Метод()` и
    `Справочники.Объект.Метод()` в файл модуля по layout XML-выгрузки 1С.
- Cross-file переход открывает целевой файл в BB preview через существующий
  `experimental_openFilePreview` с opener `monaco` и целевой строкой.
- Реализация статическая, без language server и без глобального workspace
  index.

## Не-цели

- Полный `bsl-language-server`, diagnostics, type checking, hover,
  completion, references, rename.
- Глобальный scan всех `.bsl` и persistent workspace symbol index.
- Разрешение неуточнённых методов вне текущего файла.
- Динамические вызовы, `Выполнить`, макросы, type inference, модель
  метаданных 1С за пределами dotted layout rules.
- Подсветка embedded query language внутри строк.
- Навигация в git-ref snapshots и read-only BB preview: они не открываются
  file opener'ом.
- Гарантированный cross-file переход для source без `environmentId` или
  `threadId` (например project-only workspace source); такой source остаётся
  unsupported для cross-file jump в MVP.
- code-as-spec анкеры: для node-стека нет binding-дока и `PROJECT_PREFIX`,
  механизм не применяется к коду продукта bb.

## Артефакты

- [design.md](design.md)
- [tasks.md](tasks.md)
- [operator-checklist.md](operator-checklist.md)

## Связанное

- [CONTEXT.md](../../../../CONTEXT.md) — термины «навигация BSL» и
  «статический BSL resolver».
- [ROLES.md](../../../../ROLES.md) — роль «1C-разработчик».
- [diff-occurrence-highlight][diff-occurrence-highlight] — потолок
  виртуализированного preview.

[diff-occurrence-highlight]: ../archive/2026-11-18-diff-occurrence-highlight/proposal.md
