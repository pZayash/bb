import { describe, expect, it } from "vitest";
import type * as MonacoNs from "monaco-editor";
import { bslTargetUri, bslWordAt, rememberBslTarget } from "./bsl-monaco.fork.js";

describe("bslWordAt", () => {
  it("extracts Cyrillic identifiers", () => {
    expect(bslWordAt("  ФизЛицо_ФИО(Парам)", 5)).toEqual({
      word: "ФизЛицо_ФИО",
      startColumn: 3,
      endColumn: 14,
    });
  });

  it("extracts the identifier at a cursor at its end boundary", () => {
    expect(bslWordAt("ModuleMethod(", 12)?.word).toBe("ModuleMethod");
  });

  it("does not treat whitespace as an identifier", () => {
    expect(bslWordAt("Модуль  Метод", 8)).toBeNull();
  });
});

describe("bslTargetUri", () => {
  it("builds stable encoded target URIs", () => {
    const monaco = {
      Uri: {
        parse: (value: string) => ({ toString: () => value }),
      },
    } as unknown as typeof MonacoNs;
    const first = bslTargetUri(
      monaco,
      "conf/CommonModules/СтроковыеФункцииКлиентСервер/Ext/Module.bsl",
    );
    const second = bslTargetUri(
      monaco,
      "conf/CommonModules/СтроковыеФункцииКлиентСервер/Ext/Module.bsl",
    );
    expect(first.toString()).toBe(second.toString());
    expect(first.toString()).toContain("bb-bsl-definition:///conf/CommonModules/");
    expect(first.toString()).not.toContain("Строковые");
  });
});


describe("rememberBslTarget", () => {
  it("keeps the URI target cache bounded in insertion order", () => {
    const targets = new Map<string, { path: string; line: number; column: number }>();
    for (let index = 0; index < 101; index += 1) {
      rememberBslTarget(targets, `uri-${index}`, {
        path: `path-${index}`,
        line: 1,
        column: 1,
      });
    }
    expect(targets.size).toBe(100);
    expect(targets.has("uri-0")).toBe(false);
    expect(targets.has("uri-100")).toBe(true);
    rememberBslTarget(targets, "uri-1", { path: "path-1", line: 2, column: 1 });
    rememberBslTarget(targets, "uri-101", { path: "path-101", line: 1, column: 1 });
    expect(targets.has("uri-1")).toBe(true);
    expect(targets.has("uri-2")).toBe(false);
  });
});
