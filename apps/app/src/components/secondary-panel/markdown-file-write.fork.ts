import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { extractErrorMessage } from "@bb/core-ui";
import { sdk } from "@/lib/sdk";
import {
  applyMarkdownFileTaskToggle,
  type MarkdownTaskToggleHandler,
} from "@/components/ui/markdown-task-toggle.fork";
import { resolveAbsoluteFilePath } from "@bb/shared-ui/lib/absolute-file-path";

export interface MarkdownFileWriteTarget {
  hostId?: string;
  path: string;
  rootPath?: string;
}

export function buildMarkdownFileWriteTarget({
  hostId,
  path,
  rootPath,
}: {
  hostId: string | null;
  path: string;
  rootPath: string | null;
}): MarkdownFileWriteTarget | null {
  if (hostId === null) return null;
  const absolutePath = resolveAbsoluteFilePath({ path, rootPath });
  if (absolutePath === null) return null;
  return {
    hostId,
    path: absolutePath,
    ...(rootPath === null ? {} : { rootPath }),
  };
}

export function useMarkdownFileWriteTarget(
  hostId: string | null,
  path: string,
  rootPath: string | null,
): MarkdownFileWriteTarget | null {
  return useMemo(
    () => buildMarkdownFileWriteTarget({ hostId, path, rootPath }),
    [hostId, path, rootPath],
  );
}

interface UseMarkdownFileTaskToggleArgs {
  content: string | null;
  onWritten?: () => void;
  target: MarkdownFileWriteTarget | null;
}

function targetRequest(target: MarkdownFileWriteTarget) {
  return {
    ...(target.hostId === undefined ? {} : { hostId: target.hostId }),
    path: target.path,
    ...(target.rootPath === undefined ? {} : { rootPath: target.rootPath }),
  };
}

function stripUtf8Bom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
}

function reportOutOfSync(onWritten?: () => void): void {
  toast.error("File changed on disk", {
    description: "The preview was refreshed. Toggle the checklist item again.",
  });
  onWritten?.();
}

export function useMarkdownFileTaskToggle({
  content,
  onWritten,
  target,
}: UseMarkdownFileTaskToggleArgs): MarkdownTaskToggleHandler | undefined {
  const onWrittenRef = useRef(onWritten);
  useEffect(() => {
    onWrittenRef.current = onWritten;
  }, [onWritten]);
  return useMemo(() => {
    if (content === null || target === null) return undefined;
    return async ({ checked, taskIndex }) => {
      try {
        const current = await sdk.files.read(targetRequest(target));
        if (current.contentEncoding !== "utf8") {
          toast.error("Checklist file is not editable as UTF-8 text");
          return;
        }
        if (stripUtf8Bom(current.content) !== stripUtf8Bom(content)) {
          reportOutOfSync(onWrittenRef.current);
          return;
        }
        const nextContent = applyMarkdownFileTaskToggle(
          current.content,
          taskIndex,
          checked,
        );
        if (nextContent === null) {
          reportOutOfSync(onWrittenRef.current);
          return;
        }
        const result = await sdk.files.write({
          ...targetRequest(target),
          content: nextContent,
          contentEncoding: "utf8",
          createParents: false,
          expectedSha256: current.sha256,
        });
        if (result.outcome === "conflict") {
          reportOutOfSync(onWrittenRef.current);
          return;
        }
        const notifyWritten = onWrittenRef.current;
        if (notifyWritten) notifyWritten();
      } catch (error) {
        toast.error("Failed to update checklist item", {
          description: extractErrorMessage(error) ?? "Unknown error",
        });
      }
    };
  }, [content, target]);
}
