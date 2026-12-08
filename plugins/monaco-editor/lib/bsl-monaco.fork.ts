// bb-fork(bsl-nav): Monaco definition providers and cross-file BB navigation.
import type * as MonacoNs from "monaco-editor";
import type {
  BbNavigate,
  ExperimentalLiveFileTarget,
  PluginFileOpenerSource,
} from "@get-bb/plugin-sdk/app";
import {
  extractDottedQualifiers,
  parseBslModule,
  resolveBslInModule,
  type BslModuleIndex,
} from "./bsl-navigation.fork.js";

export interface BslCrossFileRequest {
  path: string;
  source: PluginFileOpenerSource;
  qualifiers: string[];
  name: string;
}

export type BslCrossFileResult =
  | {
      kind: "found";
      path: string;
      line: number;
      column: number;
      endColumn: number;
      content: string | null;
    }
  | { kind: "not-found" };

export interface AttachBslNavigationArgs {
  monaco: typeof MonacoNs;
  editor: MonacoNs.editor.IStandaloneCodeEditor;
  model: MonacoNs.editor.ITextModel;
  path: string;
  source: PluginFileOpenerSource;
  navigate: BbNavigate;
  resolveCrossFile: (request: BslCrossFileRequest) => Promise<BslCrossFileResult>;
  isActive?: () => boolean;
}

type CrossFileCacheEntry =
  | { kind: "loading"; promise: Promise<BslCrossFileResult> }
  | { kind: "loaded"; result: BslCrossFileResult }
  | { kind: "failed" };

export interface BslTargetRecord {
  path: string;
  line: number;
  column: number;
}

interface BslEditorContext {
  editor: MonacoNs.editor.IStandaloneCodeEditor;
  model: MonacoNs.editor.ITextModel;
  path: string;
  source: PluginFileOpenerSource;
  navigate: BbNavigate;
  resolveCrossFile: (request: BslCrossFileRequest) => Promise<BslCrossFileResult>;
  isActive: (() => boolean) | undefined;
  parsedVersion: number;
  parsedIndex: BslModuleIndex;
  crossFileCache: Map<string, CrossFileCacheEntry>;
  targets: Map<string, BslTargetRecord>;
  targetModels: Map<string, MonacoNs.editor.ITextModel>;
  targetModelVersions: Map<string, number>;
}

const IDENTIFIER_PART_PATTERN = /^[\p{L}\p{N}_]$/u;
const MAX_TARGET_CACHE_ENTRIES = 100;
const contextsByModelId = new Map<string, BslEditorContext>();
const contextsByEditor = new WeakMap<
  MonacoNs.editor.ICodeEditor,
  BslEditorContext
>();

let definitionProviderRegistered = false;
let editorOpenerRegistered = false;

function isIdentifierPart(char: string | undefined): boolean {
  return char !== undefined && IDENTIFIER_PART_PATTERN.test(char);
}

export function bslWordAt(
  lineText: string,
  column: number,
): { word: string; startColumn: number; endColumn: number } | null {
  let index = column - 1;
  if (!isIdentifierPart(lineText[index])) index -= 1;
  if (!isIdentifierPart(lineText[index])) return null;
  let start = index;
  let end = index + 1;
  while (start > 0 && isIdentifierPart(lineText[start - 1])) start -= 1;
  while (end < lineText.length && isIdentifierPart(lineText[end])) end += 1;
  return {
    word: lineText.slice(start, end),
    startColumn: start + 1,
    endColumn: end + 1,
  };
}

export function bslTargetUri(
  monaco: typeof MonacoNs,
  path: string,
): MonacoNs.Uri {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return monaco.Uri.parse(`bb-bsl-definition:///${encoded}`);
}

function targetForSource(
  source: PluginFileOpenerSource,
  path: string,
): ExperimentalLiveFileTarget | null {
  if (source.kind === "workspace") {
    return source.environmentId === null
      ? null
      : { kind: "workspace", environmentId: source.environmentId, path };
  }
  if (source.kind === "thread-storage") {
    return source.threadId === null
      ? null
      : { kind: "thread-storage", threadId: source.threadId, path };
  }
  return source.experimental_hostId === undefined
    ? null
    : { kind: "host", hostId: source.experimental_hostId, path };
}

function cacheKey(path: string, qualifiers: readonly string[], name: string): string {
  return `${path.toLowerCase()}\0${qualifiers.join(".").toLowerCase()}\0${name.toLowerCase()}`;
}

function normalizedLogicalPath(path: string): string {
  return path.replace(/[\\]/gu, "/").toLowerCase();
}

function currentIndex(
  context: BslEditorContext,
): BslModuleIndex {
  const version = context.model.getVersionId();
  if (version !== context.parsedVersion) {
    context.parsedVersion = version;
    context.parsedIndex = parseBslModule(context.model.getValue());
  }
  return context.parsedIndex;
}

export function rememberBslTarget(
  targets: Map<string, BslTargetRecord>,
  key: string,
  target: BslTargetRecord,
  maxEntries = MAX_TARGET_CACHE_ENTRIES,
): string | null {
  if (targets.has(key)) targets.delete(key);
  targets.set(key, target);
  if (targets.size <= maxEntries) return null;
  const oldestKey = targets.keys().next().value;
  if (oldestKey === undefined) return null;
  targets.delete(oldestKey);
  return oldestKey;
}

function rememberTarget(
  context: BslEditorContext,
  key: string,
  target: BslTargetRecord,
): void {
  const oldestKey = rememberBslTarget(context.targets, key, target);
  if (oldestKey === null) return;
  const model = context.targetModels.get(oldestKey);
  context.targetModels.delete(oldestKey);
  context.targetModelVersions.delete(oldestKey);
  if (model !== undefined && !model.isDisposed()) model.dispose();
}

function locationForResult(
  monaco: typeof MonacoNs,
  context: BslEditorContext,
  result: Extract<BslCrossFileResult, { kind: "found" }>,
): MonacoNs.languages.Location | null {
  if (normalizedLogicalPath(result.path) === normalizedLogicalPath(context.path)) {
    return null;
  }
  const uri = bslTargetUri(monaco, result.path);
  const key = uri.toString();
  rememberTarget(context, key, {
    path: result.path,
    line: result.line,
    column: result.column,
  });
  if (result.content !== null) {
    const existing = monaco.editor.getModel(uri);
    if (existing === null || existing.isDisposed()) {
      const targetModel = monaco.editor.createModel(result.content, "bsl", uri);
      context.targetModels.set(key, targetModel);
      context.targetModelVersions.set(key, targetModel.getVersionId());
    } else {
      const cleanVersion = context.targetModelVersions.get(key);
      if (
        cleanVersion !== undefined &&
        existing.getVersionId() === cleanVersion &&
        existing.getValue() !== result.content
      ) {
        existing.setValue(result.content);
        context.targetModelVersions.set(key, existing.getVersionId());
      }
    }
  }
  return {
    uri,
    range: new monaco.Range(result.line, result.column, result.line, result.endColumn),
  };
}

function resolveCrossFile(
  context: BslEditorContext,
  qualifiers: readonly string[],
  name: string,
): Promise<BslCrossFileResult> {
  const key = cacheKey(context.path, qualifiers, name);
  const cached = context.crossFileCache.get(key);
  if (cached?.kind === "loaded") return Promise.resolve(cached.result);
  if (cached?.kind === "failed") return Promise.resolve({ kind: "not-found" });
  if (cached?.kind === "loading") return cached.promise;
  const promise = context
    .resolveCrossFile({
      path: context.path,
      source: context.source,
      qualifiers: [...qualifiers],
      name,
    })
    .then((result) => {
      context.crossFileCache.set(key, { kind: "loaded", result });
      return result;
    })
    .catch(() => {
      context.crossFileCache.set(key, { kind: "failed" });
      return { kind: "not-found" } satisfies BslCrossFileResult;
    });
  context.crossFileCache.set(key, { kind: "loading", promise });
  return promise;
}

function provideDefinition(
  monaco: typeof MonacoNs,
  context: BslEditorContext,
  position: MonacoNs.Position,
  token: MonacoNs.CancellationToken,
): MonacoNs.languages.ProviderResult<MonacoNs.languages.Definition> {
  if (context.model.isDisposed() || context.isActive?.() === false) return null;
  const lineText = context.model.getLineContent(position.lineNumber);
  const word = bslWordAt(lineText, position.column);
  if (word === null) return null;
  const linePrefix = lineText.slice(0, word.startColumn - 1);
  const qualifiers = extractDottedQualifiers(linePrefix);
  if (qualifiers.length > 0) {
    if (qualifiers.length > 2) return null;
    return resolveCrossFile(context, qualifiers, word.word).then((result) => {
      if (token.isCancellationRequested || result.kind !== "found") return null;
      const location = locationForResult(monaco, context, result);
      return location === null ? null : [location];
    });
  }
  const definition = resolveBslInModule(
    currentIndex(context),
    word.word,
    position.lineNumber,
  );
  if (definition === undefined) return null;
  return [
    {
      uri: context.model.uri,
      range: new monaco.Range(
        definition.line,
        definition.column,
        definition.line,
        definition.endColumn,
      ),
    },
  ];
}

function locationFromSelection(
  selectionOrPosition: MonacoNs.IRange | MonacoNs.IPosition | undefined,
  fallback: { line: number; column: number },
): { kind: "line"; line: number; column: number | null } {
  if (selectionOrPosition !== undefined && "lineNumber" in selectionOrPosition) {
    return {
      kind: "line",
      line: selectionOrPosition.lineNumber,
      column: selectionOrPosition.column,
    };
  }
  if (selectionOrPosition !== undefined && "startLineNumber" in selectionOrPosition) {
    return {
      kind: "line",
      line: selectionOrPosition.startLineNumber,
      column: selectionOrPosition.startColumn,
    };
  }
  return { kind: "line", line: fallback.line, column: fallback.column };
}

function ensureRegistered(monaco: typeof MonacoNs): void {
  if (!definitionProviderRegistered) {
    monaco.languages.registerDefinitionProvider("bsl", {
      provideDefinition: (model, position, token) => {
        const context = contextsByModelId.get(model.id);
        if (context === undefined) return null;
        return provideDefinition(monaco, context, position, token);
      },
    });
    definitionProviderRegistered = true;
  }
  if (!editorOpenerRegistered) {
    monaco.editor.registerEditorOpener({
      openCodeEditor: (sourceEditor, resource, selectionOrPosition) => {
        const context = contextsByEditor.get(sourceEditor);
        if (context === undefined || context.isActive?.() === false) return false;
        const targetRecord = context.targets.get(resource.toString());
        if (targetRecord === undefined) return false;
        const target = targetForSource(context.source, targetRecord.path);
        if (target === null) return false;
        return context.navigate.experimental_openFilePreview({
          target,
          location: locationFromSelection(selectionOrPosition, targetRecord),
          opener: "monaco",
        });
      },
    });
    editorOpenerRegistered = true;
  }
}

export type AttachBslNavigationForEditorArgs = Omit<
  AttachBslNavigationArgs,
  "model"
> & { language: string };

export function attachBslNavigationForEditor(
  args: AttachBslNavigationForEditorArgs,
): MonacoNs.IDisposable | null {
  if (args.language !== "bsl") return null;
  const model = args.editor.getModel();
  if (model === null) return null;
  return attachBslNavigation({ ...args, model });
}

export function attachBslNavigation(
  args: AttachBslNavigationArgs,
): MonacoNs.IDisposable {
  const context: BslEditorContext = {
    editor: args.editor,
    model: args.model,
    path: args.path,
    source: args.source,
    navigate: args.navigate,
    resolveCrossFile: args.resolveCrossFile,
    isActive: args.isActive,
    parsedVersion: -1,
    parsedIndex: { methods: [], moduleVariables: [] },
    crossFileCache: new Map(),
    targets: new Map(),
    targetModels: new Map(),
    targetModelVersions: new Map(),
  };
  contextsByModelId.set(args.model.id, context);
  contextsByEditor.set(args.editor, context);
  ensureRegistered(args.monaco);
  return {
    dispose: () => {
      if (contextsByModelId.get(args.model.id) === context) {
        contextsByModelId.delete(args.model.id);
      }
      contextsByEditor.delete(args.editor);
      for (const model of new Set(context.targetModels.values())) {
        if (!model.isDisposed()) model.dispose();
      }
      context.targetModels.clear();
      context.targetModelVersions.clear();
      context.targets.clear();
      context.crossFileCache.clear();
    },
  };
}
