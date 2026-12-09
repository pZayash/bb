import { useMemo, useState, type ComponentPropsWithoutRef } from "react";
import type { Components, ExtraProps } from "react-markdown";
import type { Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified, type PluggableList } from "unified";
import { visit } from "unist-util-visit";

export interface MarkdownTaskToggle {
  checked: boolean;
  taskIndex: number;
}

export type MarkdownTaskToggleHandler = (
  task: MarkdownTaskToggle,
) => Promise<void> | void;

export interface MarkdownTaskToggleTarget {
  checkboxOffset: number;
  checked: boolean;
  taskIndex: number;
}

export interface MarkdownTaskToggleRender {
  onToggle: MarkdownTaskToggleHandler;
  targets: readonly MarkdownTaskToggleTarget[];
}

interface HastTaskToggleNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastTaskToggleNode[];
}

type MarkdownTaskInputProps = ComponentPropsWithoutRef<"input"> & ExtraProps;

const markdownTaskParser = unified().use(remarkParse).use(remarkGfm);
const MARKDOWN_TASK_MARKER_PATTERN = /^(?:[-+*]|\d{1,9}[.)])[ \t]+\[[ xX]\]/u;
const HAST_TASK_LIST_ITEM_CLASS = "task-list-item";

function findMarkdownCheckboxOffset(
  content: string,
  listItemOffset: number,
): number | null {
  const lineEnd = content.indexOf("\n", listItemOffset);
  const line = content.slice(
    listItemOffset,
    lineEnd === -1 ? undefined : lineEnd,
  );
  const marker = MARKDOWN_TASK_MARKER_PATTERN.exec(line);
  return marker === null ? null : listItemOffset + marker[0].length - 2;
}

export function collectMarkdownTaskToggleTargets(
  content: string,
): MarkdownTaskToggleTarget[] {
  const tree = markdownTaskParser.parse(content) as Root;
  const targets: MarkdownTaskToggleTarget[] = [];
  visit(tree, "listItem", (node) => {
    if (typeof node.checked !== "boolean") return;
    const listItemOffset = node.position?.start.offset;
    if (listItemOffset === undefined) return;
    const checkboxOffset = findMarkdownCheckboxOffset(content, listItemOffset);
    if (checkboxOffset === null) return;
    targets.push({
      checkboxOffset,
      checked: node.checked,
      taskIndex: targets.length,
    });
  });
  return targets;
}

export function applyMarkdownTaskToggle(
  content: string,
  checkboxOffset: number,
  checked: boolean,
): string | null {
  if (!/^[ xX]$/u.test(content.charAt(checkboxOffset))) return null;
  return `${content.slice(0, checkboxOffset)}${checked ? "x" : " "}${content.slice(checkboxOffset + 1)}`;
}

const FRONTMATTER_PATTERN =
  /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function applyMarkdownFileTaskToggle(
  content: string,
  taskIndex: number,
  checked: boolean,
): string | null {
  const bomOffset = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  const frontmatter = FRONTMATTER_PATTERN.exec(content.slice(bomOffset));
  const bodyOffset = bomOffset + (frontmatter?.[0].length ?? 0);
  const target = collectMarkdownTaskToggleTargets(
    content.slice(bodyOffset),
  ).find((candidate) => candidate.taskIndex === taskIndex);
  if (target === undefined) return null;
  return applyMarkdownTaskToggle(
    content,
    bodyOffset + target.checkboxOffset,
    checked,
  );
}

export function useMarkdownTaskToggleRender(
  content: string,
  onToggle: MarkdownTaskToggleHandler | undefined,
): MarkdownTaskToggleRender | null {
  return useMemo(() => {
    if (onToggle === undefined) return null;
    return {
      onToggle,
      targets: collectMarkdownTaskToggleTargets(content),
    };
  }, [content, onToggle]);
}

export function withMarkdownTaskToggleRehypePlugins(
  plugins: PluggableList,
  enabled: boolean,
): PluggableList {
  return enabled ? [...plugins, rehypeMarkdownTaskToggleIndexes] : plugins;
}

export function addMarkdownTaskToggleComponent(
  components: Components,
  taskToggle: MarkdownTaskToggleRender | null,
): void {
  if (taskToggle !== null) {
    components.input = createMarkdownTaskToggleInput(taskToggle);
  }
}

function hasTaskListItemClass(value: unknown): boolean {
  if (Array.isArray(value)) return value.includes(HAST_TASK_LIST_ITEM_CLASS);
  return (
    typeof value === "string" &&
    value.split(/\s+/u).includes(HAST_TASK_LIST_ITEM_CLASS)
  );
}

function annotateTaskToggleInputs(
  node: HastTaskToggleNode,
  insideTaskListItem: boolean,
  state: { nextIndex: number },
): void {
  const isTaskListItem =
    node.tagName === "li" && hasTaskListItemClass(node.properties?.className);
  const inTaskListItem = insideTaskListItem || isTaskListItem;
  if (
    inTaskListItem &&
    node.tagName === "input" &&
    node.properties?.type === "checkbox"
  ) {
    node.properties["data-task-index"] = state.nextIndex;
    state.nextIndex += 1;
  }
  for (const child of node.children ?? []) {
    annotateTaskToggleInputs(child, inTaskListItem, state);
  }
}

export function rehypeMarkdownTaskToggleIndexes() {
  return (tree: HastTaskToggleNode) => {
    annotateTaskToggleInputs(tree, false, { nextIndex: 0 });
  };
}

function readMarkdownTaskIndex(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value !== "string" || !/^\d+$/u.test(value)) return null;
  return Number.parseInt(value, 10);
}

export function createMarkdownTaskToggleInput({
  onToggle,
  targets,
}: MarkdownTaskToggleRender) {
  return function MarkdownTaskToggleInput({
    node: _node,
    checked = false,
    disabled: _disabled,
    type: _type,
    ...inputProps
  }: MarkdownTaskInputProps) {
    const [pendingChecked, setPendingChecked] = useState<boolean | null>(null);
    const taskIndex = readMarkdownTaskIndex(
      (inputProps as Record<string, unknown>)["data-task-index"],
    );
    const target =
      taskIndex === null
        ? undefined
        : targets.find((candidate) => candidate.taskIndex === taskIndex);
    if (target === undefined) {
      return (
        <input {...inputProps} type="checkbox" checked={checked} disabled />
      );
    }

    return (
      <input
        {...inputProps}
        aria-label={inputProps["aria-label"] ?? "Toggle checklist item"}
        type="checkbox"
        checked={pendingChecked ?? checked}
        disabled={pendingChecked !== null}
        onChange={(event) => {
          const nextChecked = event.currentTarget.checked;
          setPendingChecked(nextChecked);
          void Promise.resolve()
            .then(() =>
              onToggle({
                checked: nextChecked,
                taskIndex: target.taskIndex,
              }),
            )
            .catch(() => {})
            .finally(() => setPendingChecked(null));
        }}
      />
    );
  };
}
