import { describe, expect, it } from "vitest";
import {
  candidateBslModulePaths,
  extractDottedQualifiers,
  findBslDefinitionInText,
  parseBslModule,
  resolveBslInModule,
} from "./bsl-navigation.fork.js";

const RUSSIAN_SOURCE = [
  "// Процедура КомментарийНеверно()",
  "Перем Модульная Экспорт;",
  "",
  "Процедура Тестовая(",
  "  Знач Первый,",
  "  Второй = Новый Массив(1, 2)) Экспорт",
  "  Перем Локальная;",
  "  Неявная = Первый;",
  "  Локальная = Неявная;",
  "КонецПроцедуры",
  "",
  "Функция ФизЛицо_ФИО(Знач ФизЛицо) Экспорт",
  '  Возврат "Иванов"; // Procedure СтроковаяПодделка',
  "КонецФункции",
].join("\n");

describe("parseBslModule", () => {
  it("parses Russian methods, multiline parameters, variables, and assignments", () => {
    const index = parseBslModule(RUSSIAN_SOURCE);
    expect(index.methods.map((method) => method.name)).toEqual([
      "Тестовая",
      "ФизЛицо_ФИО",
    ]);
    const procedure = index.methods[0];
    expect(procedure?.kind).toBe("procedure");
    expect(procedure?.definition).toMatchObject({ line: 4, column: 11 });
    expect(procedure?.exported).toBe(true);
    expect(procedure?.parameters.map((parameter) => parameter.name)).toEqual([
      "Первый",
      "Второй",
    ]);
    expect(procedure?.parameters[0]).toMatchObject({ line: 5, column: 8 });
    expect(procedure?.localVariables[0]).toMatchObject({
      name: "Локальная",
      line: 7,
    });
    expect(procedure?.implicitAssignments[0]).toMatchObject({
      name: "Неявная",
      line: 8,
    });
    expect(index.moduleVariables[0]).toMatchObject({
      name: "Модульная",
      kind: "module-variable",
      line: 2,
    });
    expect(index.methods.some((method) => method.name.includes("Подделка"))).toBe(false);
  });

  it("resolves lexical symbols case-insensitively", () => {
    const index = parseBslModule(RUSSIAN_SOURCE);
    expect(resolveBslInModule(index, "первый", 8)).toMatchObject({
      kind: "parameter",
      line: 5,
    });
    expect(resolveBslInModule(index, "ЛОКАЛЬНАЯ", 8)).toMatchObject({
      kind: "local-variable",
      line: 7,
    });
    expect(resolveBslInModule(index, "неявная", 9)).toMatchObject({
      kind: "implicit-variable",
      line: 8,
    });
    expect(resolveBslInModule(index, "модульная", 8)).toMatchObject({
      kind: "module-variable",
      line: 2,
    });
    expect(resolveBslInModule(index, "тестовая", 8)).toMatchObject({
      kind: "procedure",
      line: 4,
    });
  });

  it("parses English declarations", () => {
    const source = [
      "Var ModuleVar Export;",
      "Function DoThing(Val First, Second = 1) Export",
      "  LocalValue = First;",
      "EndFunction",
    ].join("\n");
    const index = parseBslModule(source);
    expect(index.methods[0]).toMatchObject({
      name: "DoThing",
      kind: "function",
      exported: true,
    });
    expect(index.methods[0]?.parameters.map((parameter) => parameter.name)).toEqual([
      "First",
      "Second",
    ]);
    expect(index.moduleVariables[0]?.name).toBe("ModuleVar");
    expect(resolveBslInModule(index, "localvalue", 3)).toMatchObject({
      kind: "implicit-variable",
      line: 3,
    });
  });

  it("parses multiline variable declarations", () => {
    const index = parseBslModule("Перем Первый,\n  Второй Экспорт;");
    expect(index.moduleVariables.map((definition) => definition.name)).toEqual([
      "Первый",
      "Второй",
    ]);
  });

  it("ignores declarations inside comments and strings", () => {
    const source = [
      "// Процедура КомментарнаяПодделка()",
      "Функция Настоящая()",
      '  Возврат "Функция СтроковаяПодделка()";',
      "КонецФункции",
    ].join("\n");
    expect(parseBslModule(source).methods.map((method) => method.name)).toEqual([
      "Настоящая",
    ]);
  });

  it("finds module-level definitions for server-side lookup", () => {
    expect(findBslDefinitionInText(RUSSIAN_SOURCE, "физлицо_фио")).toMatchObject({
      kind: "function",
      line: 12,
    });
    expect(findBslDefinitionInText(RUSSIAN_SOURCE, "Модульная")).toMatchObject({
      kind: "module-variable",
      line: 2,
    });
    expect(findBslDefinitionInText(RUSSIAN_SOURCE, "Отсутствует")).toBeUndefined();
  });
});

describe("extractDottedQualifiers", () => {
  it("extracts one and two qualifiers before the current word", () => {
    expect(extractDottedQualifiers("  Значение = СтроковыеФункцииКлиентСервер.")).toEqual([
      "СтроковыеФункцииКлиентСервер",
    ]);
    expect(extractDottedQualifiers("  Справочники.Номенклатура.")).toEqual([
      "Справочники",
      "Номенклатура",
    ]);
    expect(extractDottedQualifiers("  ЛокальнаяПеременная")).toEqual([]);
  });
});

describe("candidateBslModulePaths", () => {
  it("resolves a Configurator common module", () => {
    expect(
      candidateBslModulePaths("conf/Catalogs/Номенклатура/Ext/ManagerModule.bsl", [
        "СтроковыеФункцииКлиентСервер",
      ]),
    ).toEqual([
      "conf/CommonModules/СтроковыеФункцииКлиентСервер/Ext/Module.bsl",
    ]);
  });

  it("prefers the current extension and falls back to conf", () => {
    expect(
      candidateBslModulePaths("cfe.xml/Extension1/Catalogs/Товары/Ext/ManagerModule.bsl", [
        "ОбщийМодуль",
      ]),
    ).toEqual([
      "cfe.xml/Extension1/CommonModules/ОбщийМодуль/Ext/Module.bsl",
      "conf/CommonModules/ОбщийМодуль/Ext/Module.bsl",
    ]);
  });

  it("resolves a Configurator catalog manager module", () => {
    expect(
      candidateBslModulePaths("conf/CommonModules/ОбщийМодуль/Ext/Module.bsl", [
        "Справочники",
        "Номенклатура",
      ]),
    ).toEqual(["conf/Catalogs/Номенклатура/Ext/ManagerModule.bsl"]);
  });

  it("resolves an EDT common module", () => {
    expect(
      candidateBslModulePaths("src/Catalogs/Номенклатура/ManagerModule.bsl", [
        "СтроковыеФункцииКлиентСервер",
      ]),
    ).toEqual(["src/CommonModules/СтроковыеФункцииКлиентСервер/Module.bsl"]);
  });

  it("infers a rootless EDT layout", () => {
    expect(
      candidateBslModulePaths("CommonModules/ТекущийМодуль/Module.bsl", [
        "ДругойМодуль",
      ]),
    ).toEqual(["CommonModules/ДругойМодуль/Module.bsl"]);
  });

  it("rejects unsupported qualifier chains", () => {
    expect(
      candidateBslModulePaths("conf/CommonModules/Модуль/Ext/Module.bsl", [
        "Справочники",
        "Номенклатура",
        "Лишнее",
      ]),
    ).toEqual([]);
  });
});
