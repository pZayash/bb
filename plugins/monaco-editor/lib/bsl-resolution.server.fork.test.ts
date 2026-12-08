import { describe, expect, it, vi } from "vitest";
import {
  bslDefinitionInputSchema,
  resolveBslDefinitionRequest,
  type BslDefinitionInput,
} from "./bsl-resolution.server.fork.js";

const source: BslDefinitionInput["source"] = {
  kind: "workspace",
  threadId: "thread-1",
  environmentId: "env-1",
  projectId: null,
};

function input(overrides: Partial<BslDefinitionInput> = {}): BslDefinitionInput {
  return {
    path: "conf/Catalogs/Номенклатура/Ext/ManagerModule.bsl",
    source,
    qualifiers: ["СтроковыеФункцииКлиентСервер"],
    name: "РазложитьСтрокуВМассивПодстрок",
    ...overrides,
  };
}

function dependencies(contents: Record<string, string | null>) {
  const resolveTarget = vi.fn(async (_source: BslDefinitionInput["source"], path: string) => ({
    path,
    rootPath: "/workspace",
  }));
  const read = vi.fn(async (target: { path: string }) => {
    const content = contents[target.path];
    if (content === null || content === undefined) throw new Error("missing");
    return { content, contentEncoding: "utf8", sizeBytes: content.length };
  });
  return { resolveTarget, read };
}

describe("resolveBslDefinitionRequest", () => {
  it("returns the found method position and peek content", async () => {
    const path = "conf/CommonModules/СтроковыеФункцииКлиентСервер/Ext/Module.bsl";
    const content = [
      "Перем Кэш Экспорт;",
      "",
      "Функция РазложитьСтрокуВМассивПодстрок(Знач Строка) Экспорт",
      "  Возврат Неопределено;",
      "КонецФункции",
    ].join("\n");
    const deps = dependencies({ [path]: content });
    const result = await resolveBslDefinitionRequest(input(), deps);
    expect(result).toEqual({
      kind: "found",
      path,
      line: 3,
      column: 9,
      endColumn: 9 + "РазложитьСтрокуВМассивПодстрок".length,
      content,
    });
    expect(deps.resolveTarget).toHaveBeenCalledWith(source, path);
  });

  it("skips missing candidates and uses the extension fallback order", async () => {
    const extensionPath = "cfe.xml/Extension1/CommonModules/ОбщийМодуль/Ext/Module.bsl";
    const confPath = "conf/CommonModules/ОбщийМодуль/Ext/Module.bsl";
    const deps = dependencies({
      [confPath]: "Функция Нужная()\nКонецФункции",
    });
    const result = await resolveBslDefinitionRequest(
      input({
        path: "cfe.xml/Extension1/Catalogs/Товары/Ext/ManagerModule.bsl",
        qualifiers: ["ОбщийМодуль"],
        name: "Нужная",
      }),
      deps,
    );
    expect(result).toMatchObject({ kind: "found", path: confPath, line: 1 });
    expect(deps.read.mock.calls.map(([target]) => target.path)).toEqual([
      extensionPath,
      confPath,
    ]);
  });

  it("omits peek content for targets over one MiB", async () => {
    const path = "conf/CommonModules/СтроковыеФункцииКлиентСервер/Ext/Module.bsl";
    const prefix = "Функция РазложитьСтрокуВМассивПодстрок()\n";
    const content = `${prefix}${"x".repeat(1024 * 1024)}\nКонецФункции`;
    const result = await resolveBslDefinitionRequest(
      input(),
      dependencies({ [path]: content }),
    );
    expect(result).toMatchObject({ kind: "found", path, content: null });
  });

  it("returns not-found when no candidate contains the symbol", async () => {
    const result = await resolveBslDefinitionRequest(
      input({ name: "Отсутствующая" }),
      dependencies({
        "conf/CommonModules/СтроковыеФункцииКлиентСервер/Ext/Module.bsl":
          "Функция Другая()\nКонецФункции",
      }),
    );
    expect(result).toEqual({ kind: "not-found" });
  });
});

describe("bslDefinitionInputSchema", () => {
  it("rejects traversal as a qualifier", () => {
    expect(
      bslDefinitionInputSchema.safeParse(input({ qualifiers: ["../x"] })).success,
    ).toBe(false);
  });

  it("accepts Russian and English identifiers", () => {
    expect(
      bslDefinitionInputSchema.safeParse(
        input({ qualifiers: ["Справочники"], name: "ModuleMethod" }),
      ).success,
    ).toBe(true);
  });
});
