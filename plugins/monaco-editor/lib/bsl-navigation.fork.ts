// bb-fork(bsl-nav): static BSL symbol parser and layout resolver.
export type BslSymbolKind =
  | "procedure"
  | "function"
  | "module-variable"
  | "local-variable"
  | "parameter"
  | "implicit-variable";

export interface BslDefinition {
  name: string;
  kind: BslSymbolKind;
  line: number;
  column: number;
  endColumn: number;
}

export interface BslMethodIndex {
  name: string;
  kind: "procedure" | "function";
  definition: BslDefinition;
  startLine: number;
  signatureEndLine: number;
  endLine: number;
  exported: boolean;
  parameters: BslDefinition[];
  localVariables: BslDefinition[];
  implicitAssignments: BslDefinition[];
}

export interface BslModuleIndex {
  methods: BslMethodIndex[];
  moduleVariables: BslDefinition[];
}

const IDENTIFIER_SOURCE = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const METHOD_START_PATTERN = new RegExp(
  String.raw`^\s*(?:(?:Асинх|Async)\s+)?(Процедура|Procedure|Функция|Function)\s+(${IDENTIFIER_SOURCE})\s*\(`,
  "iu",
);
const METHOD_END_PATTERN = /^\s*(?:КонецПроцедуры|EndProcedure|КонецФункции|EndFunction)(?![\p{L}\p{N}_])/iu;
const VARIABLE_START_PATTERN = /^\s*(?:Перем|Var)\s+/iu;
const EXPORT_PATTERN = /(?:Экспорт|Export)(?![\p{L}\p{N}_])/iu;

function sanitizeBslText(text: string): string {
  const output = text.split("");
  let state: "code" | "string" | "comment" = "code";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (state === "comment") {
      if (char === "\n") {
        state = "code";
      } else {
        output[index] = char === "\r" ? "\r" : " ";
      }
      continue;
    }
    if (state === "string") {
      if (char === '"' && next === '"') {
        output[index] = " ";
        output[index + 1] = " ";
        index += 1;
        continue;
      }
      if (char === '"') {
        output[index] = " ";
        state = "code";
        continue;
      }
      if (char !== "\n" && char !== "\r") output[index] = " ";
      continue;
    }
    if (char === "/" && next === "/") {
      output[index] = " ";
      output[index + 1] = " ";
      index += 1;
      state = "comment";
      continue;
    }
    if (char === '"') {
      output[index] = " ";
      state = "string";
    }
  }
  return output.join("");
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

function positionAt(
  lineStarts: readonly number[],
  offset: number,
): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((lineStarts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return { line: low + 1, column: offset - (lineStarts[low] ?? 0) + 1 };
}

function linesOf(text: string): string[] {
  return text.split("\n").map((line) => line.replace(/\r$/u, ""));
}

function definitionAt(
  lineStarts: readonly number[],
  offset: number,
  name: string,
  kind: BslSymbolKind,
): BslDefinition {
  const position = positionAt(lineStarts, offset);
  return {
    name,
    kind,
    line: position.line,
    column: position.column,
    endColumn: position.column + name.length,
  };
}

function findMatchingParen(text: string, openOffset: number): number | null {
  let depth = 0;
  for (let index = openOffset; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    if (text[index] !== ")") continue;
    depth -= 1;
    if (depth === 0) return index;
  }
  return null;
}

function splitTopLevelCommaSegments(text: string): Array<{ start: number; end: number }> {
  const segments: Array<{ start: number; end: number }> = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) {
      segments.push({ start, end: index });
      start = index + 1;
    }
  }
  segments.push({ start, end: text.length });
  return segments;
}

function parseParameters(
  text: string,
  lineStarts: readonly number[],
  openOffset: number,
  closeOffset: number,
): BslDefinition[] {
  const parametersText = text.slice(openOffset + 1, closeOffset);
  const parameterPattern = new RegExp(
    String.raw`^\s*(?:(?:Знач|Val)\s+)?(${IDENTIFIER_SOURCE})`,
    "iu",
  );
  const parameters: BslDefinition[] = [];
  for (const segment of splitTopLevelCommaSegments(parametersText)) {
    const segmentText = parametersText.slice(segment.start, segment.end);
    const match = segmentText.match(parameterPattern);
    const name = match?.[1];
    if (match === null || name === undefined) continue;
    const localOffset = segment.start + match[0].lastIndexOf(name);
    parameters.push(
      definitionAt(lineStarts, openOffset + 1 + localOffset, name, "parameter"),
    );
  }
  return parameters;
}

function methodForLine(
  methods: readonly BslMethodIndex[],
  line: number,
): BslMethodIndex | undefined {
  return methods.find((method) => line >= method.startLine && line <= method.endLine);
}

function normalizedName(name: string): string {
  return name.toLowerCase();
}

function sameName(left: string, right: string): boolean {
  return normalizedName(left) === normalizedName(right);
}

export function parseBslModule(text: string): BslModuleIndex {
  const sanitized = sanitizeBslText(text);
  const lineStarts = computeLineStarts(sanitized);
  const lines = linesOf(sanitized);
  const methods: BslMethodIndex[] = [];
  const moduleVariables: BslDefinition[] = [];

  for (const [lineIndex, line] of lines.entries()) {
    const match = line.match(METHOD_START_PATTERN);
    if (match === null) continue;
    const keyword = match[1] ?? "";
    const name = match[2];
    if (name === undefined) continue;
    const lineNumber = lineIndex + 1;
    const lineStartOffset = lineStarts[lineIndex] ?? 0;
    const openInLine = match[0].lastIndexOf("(");
    const openOffset = lineStartOffset + openInLine;
    const closeOffset = findMatchingParen(sanitized, openOffset);
    if (closeOffset === null) continue;
    const closePosition = positionAt(lineStarts, closeOffset);
    const nameInLine = line.indexOf(name, match[0].indexOf(keyword) + keyword.length);
    const nameOffset = lineStartOffset + Math.max(0, nameInLine);
    const kind = /^(?:Функция|Function)$/iu.test(keyword) ? "function" : "procedure";
    let endLine = closePosition.line;
    for (let index = closePosition.line; index < lines.length; index += 1) {
      if (METHOD_END_PATTERN.test(lines[index] ?? "")) {
        endLine = index + 1;
        break;
      }
    }
    const afterSignature = sanitized.slice(
      closeOffset + 1,
      (lineStarts[closePosition.line] ?? sanitized.length) - 1,
    );
    methods.push({
      name,
      kind,
      definition: definitionAt(lineStarts, nameOffset, name, kind),
      startLine: lineNumber,
      signatureEndLine: closePosition.line,
      endLine,
      exported: EXPORT_PATTERN.test(afterSignature),
      parameters: parseParameters(sanitized, lineStarts, openOffset, closeOffset),
      localVariables: [],
      implicitAssignments: [],
    });
  }

  for (const [lineIndex, line] of lines.entries()) {
    const match = line.match(VARIABLE_START_PATTERN);
    if (match === null) continue;
    const lineStartOffset = lineStarts[lineIndex] ?? 0;
    const declarationsStart = lineStartOffset + match[0].length;
    const semicolonOffset = sanitized.indexOf(";", declarationsStart);
    const declarationsEnd = semicolonOffset === -1
      ? lineStartOffset + line.length
      : semicolonOffset;
    const declarationsText = sanitized.slice(declarationsStart, declarationsEnd);
    const identifierPattern = new RegExp(String.raw`^\s*(${IDENTIFIER_SOURCE})`, "iu");
    for (const segment of splitTopLevelCommaSegments(declarationsText)) {
      const segmentText = declarationsText.slice(segment.start, segment.end);
      const identifierMatch = segmentText.match(identifierPattern);
      const name = identifierMatch?.[1];
      if (identifierMatch === null || name === undefined) continue;
      if (/^(?:Экспорт|Export)$/iu.test(name)) continue;
      const localOffset = segment.start + identifierMatch[0].lastIndexOf(name);
      const lineNumber = lineIndex + 1;
      const owner = methodForLine(methods, lineNumber);
      const kind = owner === undefined ? "module-variable" : "local-variable";
      const definition = definitionAt(
        lineStarts,
        declarationsStart + localOffset,
        name,
        kind,
      );
      if (owner === undefined) moduleVariables.push(definition);
      else owner.localVariables.push(definition);
    }
  }

  const assignmentPattern = new RegExp(
    String.raw`^\s*(${IDENTIFIER_SOURCE})\s*=(?![=<>])`,
    "iu",
  );
  for (const [lineIndex, line] of lines.entries()) {
    const lineNumber = lineIndex + 1;
    const owner = methodForLine(methods, lineNumber);
    if (owner === undefined || lineNumber <= owner.signatureEndLine) continue;
    const match = line.match(assignmentPattern);
    const name = match?.[1];
    if (match === null || name === undefined) continue;
    if (owner.implicitAssignments.some((definition) => sameName(definition.name, name))) {
      continue;
    }
    const lineStartOffset = lineStarts[lineIndex] ?? 0;
    const nameInLine = line.indexOf(name);
    owner.implicitAssignments.push(
      definitionAt(lineStarts, lineStartOffset + nameInLine, name, "implicit-variable"),
    );
  }

  return { methods, moduleVariables };
}

function firstByName(
  definitions: readonly BslDefinition[],
  name: string,
): BslDefinition | undefined {
  return definitions.find((definition) => sameName(definition.name, name));
}

export function resolveBslInModule(
  index: BslModuleIndex,
  name: string,
  line: number,
): BslDefinition | undefined {
  const owner = methodForLine(index.methods, line);
  if (owner !== undefined) {
    const local =
      firstByName(owner.parameters, name) ??
      firstByName(owner.localVariables, name) ??
      firstByName(owner.implicitAssignments, name);
    if (local !== undefined) return local;
  }
  const moduleVariable = firstByName(index.moduleVariables, name);
  if (moduleVariable !== undefined) return moduleVariable;
  const method = index.methods.find((entry) => sameName(entry.name, name));
  return method?.definition;
}

export function extractDottedQualifiers(linePrefix: string): string[] {
  const pattern = new RegExp(
    String.raw`(?:^|[^\p{L}\p{N}_])((?:${IDENTIFIER_SOURCE}\.)+)$`,
    "u",
  );
  const match = linePrefix.match(pattern);
  const chain = match?.[1];
  if (chain === undefined) return [];
  return chain.slice(0, -1).split(".");
}

const METADATA_FOLDERS = new Map(
  Object.entries({
    "справочники": "Catalogs",
    catalogs: "Catalogs",
    "документы": "Documents",
    documents: "Documents",
    "обработки": "DataProcessors",
    dataprocessors: "DataProcessors",
    "отчеты": "Reports",
    reports: "Reports",
    "регистрысведений": "InformationRegisters",
    informationregisters: "InformationRegisters",
    "регистрынакопления": "AccumulationRegisters",
    accumulationregisters: "AccumulationRegisters",
    "регистрыбухгалтерии": "AccountingRegisters",
    accountingregisters: "AccountingRegisters",
    "регистрырасчета": "CalculationRegisters",
    "регистрырасчёта": "CalculationRegisters",
    calculationregisters: "CalculationRegisters",
    "планывидовхарактеристик": "ChartsOfCharacteristicTypes",
    chartsofcharacteristictypes: "ChartsOfCharacteristicTypes",
    "планысчетов": "ChartsOfAccounts",
    chartsofaccounts: "ChartsOfAccounts",
    "планывидоврасчета": "ChartsOfCalculationTypes",
    chartsofcalculationtypes: "ChartsOfCalculationTypes",
    "бизнеспроцессы": "BusinessProcesses",
    businessprocesses: "BusinessProcesses",
    "задачи": "Tasks",
    tasks: "Tasks",
  }),
);

const TOP_LEVEL_METADATA_DIRECTORIES = new Set([
  "commonmodules",
  ...[...METADATA_FOLDERS.values()].map((folder) => folder.toLowerCase()),
]);

type OneCLayout = "configurator" | "edt";

interface OneCRoot {
  root: string;
  layout: OneCLayout;
}

function normalizedSlashes(path: string): string {
  return path.replace(/[\\]/gu, "/").replace(/[/]+/gu, "/");
}

function joinRoot(root: string, segments: readonly string[]): string {
  return [root, ...segments].filter((part) => part.length > 0).join("/");
}

function rootsForCurrentPath(currentPath: string): OneCRoot[] {
  const normalized = normalizedSlashes(currentPath).replace(/^\/+/, "");
  const parts = normalized.split("/");
  const first = (parts[0] ?? "").toLowerCase();
  if (first === "conf") return [{ root: parts[0] ?? "conf", layout: "configurator" }];
  if (first === "cfe.xml" && parts.length > 2) {
    const extensionRoot = `${parts[0]}/${parts[1]}`;
    return [
      { root: extensionRoot, layout: "configurator" },
      { root: "conf", layout: "configurator" },
    ];
  }
  if (first === "src") return [{ root: parts[0] ?? "src", layout: "edt" }];
  if (TOP_LEVEL_METADATA_DIRECTORIES.has(first)) {
    const layout = parts.some((part) => part.toLowerCase() === "ext")
      ? "configurator"
      : "edt";
    return [{ root: "", layout }];
  }
  return [];
}

function candidateInRoot(
  root: OneCRoot,
  qualifiers: readonly string[],
): string | null {
  const first = qualifiers[0];
  if (first === undefined) return null;
  if (qualifiers.length === 1) {
    return root.layout === "configurator"
      ? joinRoot(root.root, ["CommonModules", first, "Ext", "Module.bsl"])
      : joinRoot(root.root, ["CommonModules", first, "Module.bsl"]);
  }
  if (qualifiers.length !== 2) return null;
  const folder = METADATA_FOLDERS.get(first.toLowerCase());
  const objectName = qualifiers[1];
  if (folder === undefined || objectName === undefined) return null;
  return root.layout === "configurator"
    ? joinRoot(root.root, [folder, objectName, "Ext", "ManagerModule.bsl"])
    : joinRoot(root.root, [folder, objectName, "ManagerModule.bsl"]);
}

export function candidateBslModulePaths(
  currentPath: string,
  qualifiers: readonly string[],
): string[] {
  const candidates: string[] = [];
  for (const root of rootsForCurrentPath(currentPath)) {
    const candidate = candidateInRoot(root, qualifiers);
    if (candidate !== null && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }
  return candidates;
}

export function findBslDefinitionInText(
  text: string,
  name: string,
): BslDefinition | undefined {
  const index = parseBslModule(text);
  const method = index.methods.find((entry) => sameName(entry.name, name));
  if (method !== undefined) return method.definition;
  return firstByName(index.moduleVariables, name);
}
