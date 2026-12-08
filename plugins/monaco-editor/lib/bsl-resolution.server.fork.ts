// bb-fork(bsl-nav): server-side deterministic cross-file BSL resolution.
import { z } from "zod";
import {
  candidateBslModulePaths,
  findBslDefinitionInText,
} from "./bsl-navigation.fork.js";

const MAX_BSL_TARGET_BYTES = 8 * 1024 * 1024;
const MAX_BSL_PEEK_BYTES = 1024 * 1024;
const IDENTIFIER_PATTERN = /^[\p{L}_][\p{L}\p{N}_]*$/u;

const sourceSchema = z
  .object({
    kind: z.enum(["workspace", "host", "thread-storage"]),
    threadId: z.string().nullable(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    experimental_hostId: z.string().optional(),
  })
  .strict();

const identifierSchema = z.string().regex(IDENTIFIER_PATTERN);

export const bslDefinitionInputSchema = z
  .object({
    path: z.string().min(1),
    source: sourceSchema,
    qualifiers: z.array(identifierSchema).min(1).max(4),
    name: identifierSchema,
  })
  .strict();

export const bslDefinitionOutputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("found"),
    path: z.string(),
    line: z.number().int().positive(),
    column: z.number().int().positive(),
    endColumn: z.number().int().positive(),
    content: z.string().nullable(),
  }),
  z.object({ kind: z.literal("not-found") }),
]);

export const bslDefinitionContract = {
  input: bslDefinitionInputSchema,
  output: bslDefinitionOutputSchema,
} as const;

export type BslDefinitionInput = z.infer<typeof bslDefinitionInputSchema>;

export interface BslResolveTargetResult {
  path: string;
  rootPath: string;
  hostId?: string;
}

export interface BslReadFileResult {
  content: string;
  contentEncoding: string;
  sizeBytes: number;
}

export interface BslDefinitionDependencies {
  resolveTarget: (
    source: BslDefinitionInput["source"],
    filePath: string,
  ) => Promise<BslResolveTargetResult>;
  read: (target: BslResolveTargetResult) => Promise<BslReadFileResult>;
}

export async function resolveBslDefinitionRequest(
  input: BslDefinitionInput,
  dependencies: BslDefinitionDependencies,
): Promise<z.infer<typeof bslDefinitionOutputSchema>> {
  for (const candidate of candidateBslModulePaths(input.path, input.qualifiers)) {
    let target: BslResolveTargetResult;
    try {
      target = await dependencies.resolveTarget(input.source, candidate);
    } catch {
      continue;
    }
    let file: BslReadFileResult;
    try {
      file = await dependencies.read(target);
    } catch {
      continue;
    }
    if (file.contentEncoding !== "utf8" || file.sizeBytes > MAX_BSL_TARGET_BYTES) {
      continue;
    }
    const definition = findBslDefinitionInText(file.content, input.name);
    if (definition === undefined) continue;
    return {
      kind: "found",
      path: candidate,
      line: definition.line,
      column: definition.column,
      endColumn: definition.endColumn,
      content: file.sizeBytes <= MAX_BSL_PEEK_BYTES ? file.content : null,
    };
  }
  return { kind: "not-found" };
}
