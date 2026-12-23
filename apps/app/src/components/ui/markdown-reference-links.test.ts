import { describe, expect, it } from "vitest";
import type { Link, Paragraph, Root } from "mdast";
import type { MarkdownLocalFileLinkRouting } from "./markdown-link-routing";
import {
  areMarkdownReferenceLinksEqual,
  parseGitHubRemote,
  remarkReferenceLinks,
  type MarkdownReferenceLinks,
} from "./markdown-reference-links";

const localFile: MarkdownLocalFileLinkRouting = {
  absoluteLinks: { kind: "trusted-host" },
  hostId: "host_1",
  onOpenLink: () => true,
  relativeLinks: { baseDir: "/work/repo", rootPath: "/work/repo" },
};

const references: MarkdownReferenceLinks = {
  github: { owner: "bborn", repo: "bb" },
  linear: [{ workspace: "offerlabhq", teams: ["OL"] }],
};

function linkify(
  text: string,
  options: {
    localFile?: MarkdownLocalFileLinkRouting | undefined;
    references?: MarkdownReferenceLinks;
  } = {},
): string[] {
  const tree: Root = {
    type: "root",
    children: [
      { type: "paragraph", children: [{ type: "text", value: text }] },
    ],
  };
  remarkReferenceLinks({
    localFile: "localFile" in options ? options.localFile : localFile,
    references: options.references ?? references,
  })(tree);
  const paragraph = tree.children[0] as Paragraph;
  return paragraph.children
    .filter((child): child is Link => child.type === "link")
    .map(
      (link) =>
        `${link.children[0]?.type === "text" ? link.children[0].value : ""} -> ${link.url}`,
    );
}

describe("remarkReferenceLinks", () => {
  it("links relative, absolute and thread-storage file paths", () => {
    expect(
      linkify(
        "Open research/super-bowl-outreach-2026-12-23.md or /Users/me/.bb/thread-storage/thr_1/notes.md and src/a.ts:12.",
      ),
    ).toEqual([
      "research/super-bowl-outreach-2026-12-23.md -> research/super-bowl-outreach-2026-12-23.md",
      "/Users/me/.bb/thread-storage/thr_1/notes.md -> /Users/me/.bb/thread-storage/thr_1/notes.md",
      "src/a.ts:12 -> src/a.ts:12",
    ]);
  });

  it("links a bare README.md but not Node.js or a domain path", () => {
    expect(linkify("See README.md, Node.js and github.com/a/b.md.")).toEqual([
      "README.md -> README.md",
    ]);
  });

  it("leaves a trailing sentence period outside the link", () => {
    expect(linkify("Edit docs/guide.md.")).toEqual([
      "docs/guide.md -> docs/guide.md",
    ]);
  });

  it("links no file paths without local file routing", () => {
    expect(linkify("see docs/guide.md", { localFile: undefined })).toEqual([]);
  });

  it("links PR numbers to the thread's repo", () => {
    expect(linkify("Fixed in #155, PR 156 and pull request #157.")).toEqual([
      "#155 -> https://github.com/bborn/bb/pull/155",
      "PR 156 -> https://github.com/bborn/bb/pull/156",
      "pull request #157 -> https://github.com/bborn/bb/pull/157",
    ]);
  });

  it("links owner/repo#N even when the repo is unknown, and nothing else", () => {
    const unknown = { ...references, github: null };
    expect(
      linkify("get-bb/bb#12 but not #155 or PR 156", { references: unknown }),
    ).toEqual(["get-bb/bb#12 -> https://github.com/get-bb/bb/pull/12"]);
  });

  it("skips color-like and single-digit bare numbers", () => {
    expect(linkify("use #000 and #999, ranked #1, but #155")).toEqual([
      "#155 -> https://github.com/bborn/bb/pull/155",
    ]);
  });

  it("links only known Linear teams", () => {
    expect(linkify("OL-4957, TASK-122, UTF-8, SHA-256 and OL-12.")).toEqual([
      "OL-4957 -> https://linear.app/offerlabhq/issue/OL-4957",
      "OL-12 -> https://linear.app/offerlabhq/issue/OL-12",
    ]);
  });

  it("skips text that is already a link or inline code", () => {
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            {
              type: "link",
              url: "https://x.test",
              children: [{ type: "text", value: "OL-1 and #2" }],
            },
            { type: "inlineCode", value: "OL-3" },
          ],
        },
      ],
    };
    remarkReferenceLinks({ localFile, references })(tree);
    const paragraph = tree.children[0] as Paragraph;
    expect(paragraph.children).toHaveLength(2);
    expect((paragraph.children[0] as Link).children).toHaveLength(1);
  });
});

describe("parseGitHubRemote", () => {
  it.each([
    ["https://github.com/bborn/bb.git", { owner: "bborn", repo: "bb" }],
    ["git@github.com:get-bb/bb.git", { owner: "get-bb", repo: "bb" }],
    ["ssh://git@github.com/o/r", { owner: "o", repo: "r" }],
    ["https://gitlab.com/o/r.git", null],
    [null, null],
  ])("%s", (url, expected) => {
    expect(parseGitHubRemote(url)).toEqual(expected);
  });
});

describe("areMarkdownReferenceLinksEqual", () => {
  it("compares by value", () => {
    expect(
      areMarkdownReferenceLinksEqual(references, {
        github: { owner: "bborn", repo: "bb" },
        linear: [{ workspace: "offerlabhq", teams: ["OL"] }],
      }),
    ).toBe(true);
    expect(
      areMarkdownReferenceLinksEqual(references, {
        ...references,
        github: null,
      }),
    ).toBe(false);
  });
});
