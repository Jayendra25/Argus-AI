"use client";

import {
  memo,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/client/clipboard";

type MarkdownPlugins = NonNullable<ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>;
type RehypePlugins = NonNullable<ComponentProps<typeof ReactMarkdown>["rehypePlugins"]>;

/* -------------------------------------------------------------------------- */
/* remark plugin: turn [S1] / [S1, S2] markers into clickable citation links  */
/* -------------------------------------------------------------------------- */

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
}

const CITATION_PATTERN = /\[(S\d+(?:\s*,\s*S\d+)*)\]/gi;

function splitCitationText(text: string, validIds: ReadonlySet<string>): MdNode[] | null {
  const pattern = new RegExp(CITATION_PATTERN.source, "gi");
  const output: MdNode[] = [];
  let lastIndex = 0;
  let changed = false;
  let match = pattern.exec(text);

  while (match !== null) {
    const ids: string[] = [];
    for (const raw of match[1].split(",")) {
      const id = raw.trim().toUpperCase();
      if (validIds.has(id) && !ids.includes(id)) ids.push(id);
    }

    if (ids.length === 0) {
      match = pattern.exec(text);
      continue;
    }

    changed = true;
    if (match.index > lastIndex) {
      output.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }

    ids.forEach((id, index) => {
      if (index > 0) output.push({ type: "text", value: ", " });
      output.push({
        type: "link",
        url: `#source-${id}`,
        children: [{ type: "text", value: id }],
        data: {
          hName: "a",
          hProperties: {
            href: `#source-${id}`,
            className: ["citation-link"],
            "aria-label": `Jump to source ${id}`,
            "data-citation": id,
          },
        },
      });
    });

    lastIndex = match.index + match[0].length;
    match = pattern.exec(text);
  }

  if (!changed) return null;
  if (lastIndex < text.length) {
    output.push({ type: "text", value: text.slice(lastIndex) });
  }
  return output;
}

const SKIPPED_CONTAINERS = new Set(["link", "linkReference", "definition", "code", "inlineCode"]);

function transformCitations(node: MdNode, validIds: ReadonlySet<string>): void {
  if (!node.children || SKIPPED_CONTAINERS.has(node.type)) return;

  const nextChildren: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      const replaced = splitCitationText(child.value, validIds);
      if (replaced) {
        nextChildren.push(...replaced);
        continue;
      }
      nextChildren.push(child);
    } else {
      transformCitations(child, validIds);
      nextChildren.push(child);
    }
  }
  node.children = nextChildren;
}

/**
 * Builds a remark plugin that only links markers whose source id was actually
 * captured from search this turn. Unknown ids stay as plain text.
 */
function createRemarkCitations(validIds: ReadonlySet<string>) {
  return function remarkCitations() {
    return function transform(tree: unknown) {
      if (tree && typeof tree === "object") {
        transformCitations(tree as MdNode, validIds);
      }
    };
  };
}

/* -------------------------------------------------------------------------- */
/* Component overrides                                                        */
/* -------------------------------------------------------------------------- */

function MarkdownLink({
  href,
  children,
  ...props
}: ComponentProps<"a">): ReactNode {
  if (typeof href === "string" && href.startsWith("#source-")) {
    return (
      <a href={href} className="citation-link">
        {children}
      </a>
    );
  }

  if (typeof href === "string" && /^https?:\/\//i.test(href)) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="markdown-link"
        title={href}
      >
        {children}
      </a>
    );
  }

  return (
    <a href={href} className="markdown-link" {...props}>
      {children}
    </a>
  );
}

function CodeBlockPre({ children, ...props }: ComponentProps<"pre">): ReactNode {
  const preRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  let language = "";
  const firstChild = Array.isArray(children) ? children[0] : children;
  if (firstChild && typeof firstChild === "object" && "props" in firstChild) {
    const className = (firstChild as { props?: { className?: unknown } }).props?.className;
    if (typeof className === "string") {
      const match = /language-([\w+#.-]+)/.exec(className);
      if (match) language = match[1];
    }
  }

  const handleCopy = async () => {
    const text = (preRef.current?.innerText ?? "").replace(/\n$/, "");
    const ok = await copyToClipboard(text);
    if (!ok) {
      toast.error("Couldn't copy the code block");
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="code-block">
      <div className="code-block-bar">
        <span>{language || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="code-copy-button"
          aria-label={copied ? "Code copied" : "Copy code"}
        >
          {copied ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre ref={preRef} {...props}>
        {children}
      </pre>
    </div>
  );
}

function MarkdownTable({ children, ...props }: ComponentProps<"table">): ReactNode {
  return (
    <div className="table-wrap">
      <table {...props}>{children}</table>
    </div>
  );
}

function MarkdownImage({ src, alt, ...props }: ComponentProps<"img">): ReactNode {
  // Markdown images are rendered as plain <img>; next/image is unnecessary for
  // arbitrary remote URLs inside answers.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={typeof src === "string" ? src : undefined} alt={alt ?? ""} loading="lazy" {...props} />;
}

const MARKDOWN_COMPONENTS: Components = {
  a: MarkdownLink,
  pre: CodeBlockPre,
  table: MarkdownTable,
  img: MarkdownImage,
};

const REHYPE_PLUGINS: RehypePlugins = [
  [rehypeHighlight, { detect: false, ignoreMissing: true }],
];

export interface MarkdownProps {
  content: string;
  /** Source ids captured this turn. Only these become clickable citation links. */
  sourceIds: readonly string[];
}

/**
 * Renders assistant Markdown safely: raw HTML is never interpreted, links open
 * in a new tab with `noopener`, code is highlighted, and [S#] markers link to
 * the matching card in the Sources list.
 */
export const Markdown = memo(function Markdown({ content, sourceIds }: MarkdownProps) {
  const remarkPlugins = useMemo<MarkdownPlugins>(() => {
    const validIds = new Set(sourceIds.map((id) => id.toUpperCase()));
    return [remarkGfm, createRemarkCitations(validIds)];
  }, [sourceIds]);

  return (
    <div className="prose-argus">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={REHYPE_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
