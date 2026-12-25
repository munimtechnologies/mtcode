import type { Dispatch, SetStateAction } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { COMPOSER_CONTEXT_CLIPBOARD_MIME } from "@t3tools/shared/composerContextClipboard";

const hooks = vi.hoisted(() => {
  let cursor = 0;
  let slots: unknown[] = [];

  const nextIndex = () => cursor++;
  const unmount = () => {
    for (const slot of slots) {
      if (
        typeof slot === "object" &&
        slot !== null &&
        "effectCleanup" in slot &&
        typeof slot.effectCleanup === "function"
      ) {
        slot.effectCleanup();
        slot.effectCleanup = undefined;
      }
    }
  };

  return {
    beginRender() {
      cursor = 0;
    },
    reset() {
      unmount();
      cursor = 0;
      slots = [];
    },
    unmount,
    useCallback<T>(callback: T): T {
      nextIndex();
      return callback;
    },
    useEffect(effect: () => void | (() => void)): void {
      const index = nextIndex();
      if (slots[index] === undefined) {
        slots[index] = { effectCleanup: effect() };
      }
    },
    // Insertion/layout effects without deps run on every render (useStableCallback relies on this).
    useInsertionEffect(effect: () => void | (() => void)): void {
      nextIndex();
      effect();
    },
    useLayoutEffect(effect: () => void | (() => void)): void {
      nextIndex();
      effect();
    },
    useRef<T>(initialValue: T): { current: T } {
      const index = nextIndex();
      if (slots[index] === undefined) {
        slots[index] = { current: initialValue };
      }
      return slots[index] as { current: T };
    },
    useState<T>(initialValue: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
      const index = nextIndex();
      if (slots[index] === undefined) {
        slots[index] =
          typeof initialValue === "function" ? (initialValue as () => T)() : initialValue;
      }
      const setValue: Dispatch<SetStateAction<T>> = (nextValue) => {
        const previous = slots[index] as T;
        slots[index] =
          typeof nextValue === "function" ? (nextValue as (value: T) => T)(previous) : nextValue;
      };
      return [slots[index] as T, setValue];
    },
  };
});

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useCallback: hooks.useCallback,
    useEffect: hooks.useEffect,
    useInsertionEffect: hooks.useInsertionEffect,
    useLayoutEffect: hooks.useLayoutEffect,
    useRef: hooks.useRef,
    useState: hooks.useState,
  };
});

import { toastManager } from "../components/ui/toast";
import { copyActiveReference, resolveActiveReferenceCopyTarget } from "../lib/copyThreadReference";
import {
  namedClipboardTarget,
  useCopyToClipboard,
  writePngToClipboard,
  writeTextToClipboard,
} from "./useCopyToClipboard";

async function flushClipboardWrite(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

afterEach(() => {
  hooks.reset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("writeTextToClipboard", () => {
  it("reserves plain text even when an extra flavor attempts to replace it", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { write, writeText: vi.fn() } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly data: Record<string, Blob>) {}
      },
    );
    await expect(
      writeTextToClipboard("original", undefined, {
        "text/plain": "replacement",
        "text/html": "<b>original</b>",
      }),
    ).resolves.toBe(true);
    const items = write.mock.calls[0]![0] as Array<{ data: Record<string, Blob> }>;
    expect(await items[0]!.data["text/plain"]!.text()).toBe("original");
  });
  it("reports a rejected HTML copy without silently copying only plain text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {
      clipboard: { write: vi.fn().mockRejectedValue(new Error("denied")), writeText },
    });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly data: Record<string, Blob>) {}
      },
    );
    await expect(
      writeTextToClipboard(
        "<table></table>",
        undefined,
        { "text/html": "<table></table>" },
        { requireHtml: true },
      ),
    ).rejects.toMatchObject({ _tag: "ClipboardWriteError" });
    expect(writeText).not.toHaveBeenCalled();
    await expect(writeTextToClipboard("plain")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("plain");
  });

  it("keeps caller-built rich HTML when attaching a context fragment", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { write, writeText: vi.fn() } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly data: Record<string, Blob>) {}
      },
    );
    const fragment = JSON.stringify({ version: 1, source: {}, records: [] });
    const rich = "<p><strong>Message</strong></p>";

    await expect(
      writeTextToClipboard("Message", undefined, {
        [COMPOSER_CONTEXT_CLIPBOARD_MIME]: fragment,
        "text/html": rich,
      }),
    ).resolves.toBe(true);

    const items = write.mock.calls[0]![0] as Array<{ data: Record<string, Blob> }>;
    const html = await items[0]!.data["text/html"]!.text();
    expect(html).toContain(rich);
    expect(html).toContain("data-t3-context-fragment=");
  });

  it.each([true, false])(
    "keeps empty values as a no-op with Clipboard API support: %s",
    async (available) => {
      const writeText = vi.fn();
      vi.stubGlobal("window", {});
      const execCommand = vi.fn();
      vi.stubGlobal("navigator", available ? { clipboard: { writeText } } : {});
      vi.stubGlobal("document", { execCommand });

      await expect(writeTextToClipboard("", namedClipboardTarget("plan"))).resolves.toBe(false);
      expect(writeText).not.toHaveBeenCalled();
      expect(execCommand).not.toHaveBeenCalled();
    },
  );

  it("writes the complete multiline value without transforming it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const diagnostic = "Provider failed\ncaused by: socket closed\nrequest id: abc-123";

    await expect(
      writeTextToClipboard(diagnostic, namedClipboardTarget("error-message")),
    ).resolves.toBe(true);

    expect(writeText).toHaveBeenCalledWith(diagnostic);
  });
});

describe("useCopyToClipboard", () => {
  it("shows copied state only after success and resets it after the timeout", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const onCopy = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const options = { timeout: 1000, onCopy };

    hooks.beginRender();
    const initial = useCopyToClipboard<string>(options);
    initial.copyToClipboard("complete diagnostic", "thread-a");
    await flushClipboardWrite();

    hooks.beginRender();
    expect(useCopyToClipboard<string>(options).isCopied).toBe(true);
    expect(onCopy).toHaveBeenCalledWith("thread-a");

    vi.advanceTimersByTime(1000);
    hooks.beginRender();
    expect(useCopyToClipboard<string>(options).isCopied).toBe(false);
  });

  it("clears copied feedback when a repeat attempt fails", async () => {
    vi.useFakeTimers();
    const cause = new Error("clipboard permission revoked");
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(cause);
    const onError = vi.fn();
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const options = { timeout: 1000, target: namedClipboardTarget("error-message"), onError };

    hooks.beginRender();
    let current = useCopyToClipboard<string>(options);
    current.copyToClipboard("first diagnostic", "thread-a");
    await flushClipboardWrite();

    hooks.beginRender();
    current = useCopyToClipboard<string>(options);
    expect(current.isCopied).toBe(true);
    current.copyToClipboard("second diagnostic", "thread-a");

    hooks.beginRender();
    expect(useCopyToClipboard<string>(options).isCopied).toBe(false);
    await flushClipboardWrite();

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ cause, target: "error-message" }),
      "thread-a",
    );
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores stale completions from an earlier copy attempt", async () => {
    let resolveFirstWrite!: () => void;
    const firstWrite = new Promise<void>((resolve) => {
      resolveFirstWrite = resolve;
    });
    const writeText = vi.fn().mockReturnValueOnce(firstWrite).mockResolvedValueOnce(undefined);
    const onCopy = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const options = { timeout: 0, onCopy };

    hooks.beginRender();
    const current = useCopyToClipboard<string>(options);
    current.copyToClipboard("older diagnostic", "older");
    current.copyToClipboard("newer diagnostic", "newer");
    await flushClipboardWrite();

    expect(onCopy).toHaveBeenCalledOnce();
    expect(onCopy).toHaveBeenCalledWith("newer");

    resolveFirstWrite();
    await flushClipboardWrite();
    expect(onCopy).toHaveBeenCalledOnce();
  });

  it("ignores a pending clipboard completion after unmount", async () => {
    vi.useFakeTimers();
    let resolveWrite!: () => void;
    const pendingWrite = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    const writeText = vi.fn().mockReturnValue(pendingWrite);
    const onCopy = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    hooks.beginRender();
    const current = useCopyToClipboard<void>({ onCopy });
    current.copyToClipboard("diagnostic");
    hooks.unmount();
    resolveWrite();
    await flushClipboardWrite();

    expect(onCopy).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("writePngToClipboard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts the write before the image is ready, so the click still counts", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly data: Record<string, Promise<Blob>>) {}
      },
    );
    let finish: (png: Blob) => void = () => {};
    const png = new Promise<Blob>((resolve) => {
      finish = resolve;
    });

    const copied = writePngToClipboard(() => png);
    expect(write).toHaveBeenCalledTimes(1);
    const items = write.mock.calls[0]![0] as Array<{ data: Record<string, Promise<Blob>> }>;
    expect(items[0]!.data["image/png"]).toBe(png);
    finish(new Blob([], { type: "image/png" }));
    await expect(copied).resolves.toBe(true);
  });
});

describe("resolveActiveReferenceCopyTarget", () => {
  const envId = EnvironmentId.make("env-1");
  const threadRef = { environmentId: envId, threadId: ThreadId.make("thread-1") };
  const thread = {
    threadRef,
    title: "Main thread",
    linkedPullRequestUrl: null,
  };
  const linkedPr: ThreadPullRequestLink = {
    host: "github.com",
    repository: "pingdotgg/t3code",
    number: 99,
    url: "https://github.com/pingdotgg/t3code/pull/99",
    source: "manual",
    linkedAt: "2026-01-01T00:00:00.000Z",
    snapshot: null,
    stack: null,
  };

  it("copies the browser URL when a loaded browser tab is active", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: { id: "browser:tab-1", kind: "preview", resourceId: "tab-1" },
        browserUrl: "https://example.com/docs",
        thread: { ...thread, pullRequests: [linkedPr] },
      }),
    ).toMatchObject({
      kind: "browser-url",
      value: "https://example.com/docs",
      paletteTitle: "Copy browser URL",
      successTitle: "Browser URL copied",
    });
  });

  it("falls back to the thread reference when a browser tab is blank", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: { id: "browser:new", kind: "preview", resourceId: null },
        browserUrl: null,
        thread,
      }),
    ).toMatchObject({
      kind: "thread",
      value: "https://app.t3.codes/threads/env-1/thread-1",
      paletteTitle: "Copy thread",
      successTitle: "Thread copied",
    });
  });

  it("copies the open PR or MR link and returns null while an open PR is still loading", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "pull-request:gitlab.com:group/repo#42",
          kind: "pull-request",
          projectId: "proj-1",
          host: "gitlab.com",
          repository: "group/repo",
          number: 42,
        },
        pullRequestUrl: "https://gitlab.com/group/repo/-/merge_requests/42",
        thread,
      }),
    ).toMatchObject({
      kind: "pull-request",
      value: "https://gitlab.com/group/repo/-/merge_requests/42",
      paletteTitle: "Copy MR link",
      successTitle: "MR link copied",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "pull-request:github.com:pingdotgg/t3code#14",
          kind: "pull-request",
          projectId: "proj-1",
          repository: "pingdotgg/t3code",
          number: 14,
        },
        pullRequestUrl: null,
        thread: { ...thread, pullRequests: [linkedPr] },
      }),
    ).toBeNull();
  });

  it("copies the open issue link and returns null while an open issue is still loading", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "issue:github:owner/repo#7",
          kind: "issue",
          projectId: "proj-1",
          tracker: "github",
          scope: "owner/repo",
          key: "7",
        },
        issueUrl: "https://github.com/owner/repo/issues/7",
        thread,
      }),
    ).toMatchObject({
      kind: "issue",
      value: "https://github.com/owner/repo/issues/7",
      paletteTitle: "Copy issue link",
      successTitle: "Issue link copied",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "issue:github:owner/repo#7",
          kind: "issue",
          projectId: "proj-1",
          tracker: "github",
          scope: "owner/repo",
          key: "7",
        },
        issueUrl: null,
        thread,
      }),
    ).toBeNull();
  });

  it("copies file and folder paths for file and files surfaces", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "file:src/app.ts",
          kind: "file",
          relativePath: "src/app.ts",
          revealLine: null,
          revealRequestId: 0,
        },
        workspaceRoot: "/repo",
        thread,
      }),
    ).toMatchObject({
      kind: "file",
      value: "src/app.ts",
      paletteTitle: "Copy file path",
      successTitle: "File path copied",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: { id: "files", kind: "files" },
        workspaceRoot: "/repo",
        thread,
      }),
    ).toMatchObject({
      kind: "folder",
      value: "/repo",
      paletteTitle: "Copy folder path",
      successTitle: "Folder path copied",
    });
  });

  it("copies turn file paths and commit SHAs in diff surfaces, falling back for branch diffs", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: { id: "diff", kind: "diff" },
        diffSelection: {
          kind: "turn",
          turnId: "run-1" as never,
          filePath: "src/index.ts",
          revealRequestId: 1,
        },
        workspaceRoot: "/repo",
        thread,
      }),
    ).toMatchObject({
      kind: "file",
      value: "src/index.ts",
      successTitle: "File path copied",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: { id: "diff", kind: "diff" },
        diffSelection: { kind: "commit", sha: "abc1234", baseRef: "main" },
        thread,
      }),
    ).toMatchObject({
      kind: "commit",
      value: "abc1234",
      paletteTitle: "Copy commit SHA",
      successTitle: "Commit SHA copied",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: { id: "diff", kind: "diff" },
        diffSelection: { kind: "branch", baseRef: "main" },
        thread: { ...thread, pullRequests: [linkedPr] },
      }),
    ).toMatchObject({
      kind: "pull-request",
      value: linkedPr.url,
    });
  });

  it("copies side chat and linked thread references when open in the right panel", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "thread:side-1",
          kind: "thread",
          threadId: ThreadId.make("side-1"),
        },
        panelEnvironmentId: envId,
        sideThreadTitle: "Side investigation",
        thread,
      }),
    ).toMatchObject({
      kind: "thread",
      value: "https://app.t3.codes/threads/env-1/side-1",
      description: "Side investigation",
      successTitle: "Thread copied",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: {
          id: "linked-thread:env-1:env-2:remote-1",
          kind: "linked-thread",
          viaEnvironmentId: envId,
          environmentId: EnvironmentId.make("env-2"),
          threadId: ThreadId.make("remote-1"),
          label: "Remote box",
          title: "Remote thread",
        },
        thread,
      }),
    ).toMatchObject({
      kind: "thread",
      value: "https://app.t3.codes/threads/env-2/remote-1",
      description: "Remote thread",
      successTitle: "Thread copied",
    });
  });

  it("preserves thread and linked PR fallback when the right panel is closed", () => {
    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: null,
        thread,
      }),
    ).toMatchObject({
      kind: "thread",
      value: "https://app.t3.codes/threads/env-1/thread-1",
    });

    expect(
      resolveActiveReferenceCopyTarget({
        activeSurface: null,
        thread: { ...thread, pullRequests: [linkedPr] },
      }),
    ).toMatchObject({
      kind: "pull-request",
      value: linkedPr.url,
      successTitle: "PR link copied",
    });
  });
});

describe("copyActiveReference", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows a replacement success toast only when notifySuccess is enabled", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const addSpy = vi.spyOn(toastManager, "add").mockReturnValue("toast-1");
    const closeSpy = vi.spyOn(toastManager, "close").mockImplementation(() => undefined);

    const target = resolveActiveReferenceCopyTarget({
      activeSurface: { id: "browser:tab-1", kind: "preview", resourceId: "tab-1" },
      browserUrl: "https://example.com/",
      thread: null,
    })!;

    await copyActiveReference(target);
    expect(writeText).toHaveBeenCalledWith("https://example.com/");
    expect(addSpy).not.toHaveBeenCalled();

    await copyActiveReference(target, { notifySuccess: true });
    expect(addSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "success",
        title: "Browser URL copied",
        description: "https://example.com/",
      }),
    );

    await copyActiveReference(target, { notifySuccess: true });
    expect(closeSpy).toHaveBeenCalledWith("toast-1");
  });
});
