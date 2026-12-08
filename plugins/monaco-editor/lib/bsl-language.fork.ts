// bb-fork(bsl-nav): BSL language registration for the Monaco bundle.
import type * as MonacoNs from "monaco-editor";

const IDENTIFIER_START = "a-zA-Z_\u0410-\u044F\u0401\u0451";
const IDENTIFIER_PART = `${IDENTIFIER_START}0-9`;

const KEYWORDS = [
  "Асинх",
  "Async",
  "Await",
  "Break",
  "Continue",
  "Do",
  "Each",
  "Else",
  "ElsIf",
  "EndDo",
  "EndFunction",
  "EndIf",
  "EndProcedure",
  "EndTry",
  "Execute",
  "Except",
  "Export",
  "False",
  "For",
  "Function",
  "Goto",
  "If",
  "In",
  "New",
  "Not",
  "Null",
  "Procedure",
  "Raise",
  "Return",
  "Then",
  "To",
  "True",
  "Try",
  "Undefined",
  "Val",
  "Var",
  "While",
  "Асинх",
  "Возврат",
  "Выполнить",
  "ВызватьИсключение",
  "Для",
  "Если",
  "Ждать",
  "Знач",
  "И",
  "Из",
  "Или",
  "Исключение",
  "Истина",
  "Каждого",
  "КонецЕсли",
  "КонецПопытки",
  "КонецПроцедуры",
  "КонецФункции",
  "КонецЦикла",
  "Ложь",
  "Новый",
  "Не",
  "Неопределено",
  "Перейти",
  "Перем",
  "По",
  "Попытка",
  "Прервать",
  "Продолжить",
  "Процедура",
  "Тогда",
  "Функция",
  "Цикл",
  "Экспорт",
];

export function registerBslLanguage(monaco: typeof MonacoNs): void {
  if (monaco.languages.getLanguages().some((language) => language.id === "bsl")) {
    return;
  }
  monaco.languages.register({
    id: "bsl",
    extensions: [".bsl"],
    aliases: ["BSL", "1C", "1C:Enterprise"],
  });
  monaco.languages.setMonarchTokensProvider("bsl", {
    defaultToken: "",
    ignoreCase: true,
    brackets: [
      { open: "(", close: ")", token: "delimiter.parenthesis" },
      { open: "[", close: "]", token: "delimiter.square" },
    ],
    keywords: KEYWORDS,
    operators: ["=", "<", ">", "<=", ">=", "<>", "+", "-", "*", "/", "%"],
    symbols: /[=><+\-*\/%;,]+/u,
    tokenizer: {
      root: [
        { include: "@whitespace" },
        [/^\s*#.*$/u, "keyword.control"],
        [/^\s*&.*$/u, "entity.other.attribute-name"],
        [/"/u, { token: "string.quote", next: "@string" }],
        [
          new RegExp(`[${IDENTIFIER_START}][${IDENTIFIER_PART}]*`, "u"),
          { cases: { "@keywords": "keyword", "@default": "identifier" } },
        ],
        [/[0-9_]*\.[0-9_]+(?:[eE][+-]?[0-9]+)?/u, "number.float"],
        [/[0-9_]+/u, "number"],
        [/[;,.]/u, "delimiter"],
        [/[()[\]]/u, "@brackets"],
        [
          /@symbols/,
          { cases: { "@operators": "operator", "@default": "" } },
        ],
      ],
      whitespace: [
        [/[ \t\r\n]+/u, ""],
        [/\/\/.*$/u, "comment"],
      ],
      string: [
        [/[^"|\n]+/u, "string"],
        [/""/u, "string.escape"],
        [/"/u, { token: "string.quote", next: "@pop" }],
        [/\|/u, "string"],
        [/\n/u, "string"],
      ],
    },
  });
  monaco.languages.setLanguageConfiguration("bsl", {
    comments: { lineComment: "//" },
    brackets: [
      ["(", ")"],
      ["[", "]"],
    ],
    autoClosingPairs: [
      { open: "(", close: ")" },
      { open: "[", close: "]" },
      { open: '"', close: '"', notIn: ["string", "comment"] },
    ],
    surroundingPairs: [
      { open: "(", close: ")" },
      { open: "[", close: "]" },
      { open: '"', close: '"' },
    ],
    folding: {
      markers: {
        start: /^\s*#(?:область|region)\b/iu,
        end: /^\s*#(?:конецобласти|endregion)\b/iu,
      },
    },
  });
}
