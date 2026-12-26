import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EditorId } from "@t3tools/contracts/editor";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render as renderUi } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import type { RemoteOpenState } from "../../remoteOpen";

const state = vi.hoisted(() => ({
  allowed: new Set<string>(),
  remote: { mode: "local-exec" } as RemoteOpenState,
  clientEditors: ["vscode"] as readonly EditorId[],
  run: vi.fn(),
  openUrl: vi.fn(),
  setPreferred: vi.fn(),
  markHintSeen: vi.fn(),
  listeners: new Set<() => void>(),
}));

vi.mock(import("../../state/session"), async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const readEnvironmentScope = (environmentId: string, scope: string) =>
    scope === AuthOrchestrationOperateScope && state.allowed.has(environmentId);
  return {
    ...(await importOriginal()),
    readEnvironmentScope: readEnvironmentScope as never,
    useEnvironmentScope: ((environmentId: string, scope: string) =>
      useSyncExternalStore(
        (listener) => {
          state.listeners.add(listener);
          return () => state.listeners.delete(listener);
        },
        () => readEnvironmentScope(environmentId, scope),
      )) as never,
  };
});
// Fork: the external-terminal item reads server settings, which this test does not set up.
vi.mock(import("./ExternalTerminalMenuItem"), () => ({
  ExternalTerminalMenuItem: (() => null) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => state.run) as never,
}));
vi.mock(import("../../connection/catalog"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const catalogValueAtom = Atom.make({
    isReady: true,
    entries: new Map([[EnvironmentId.make("selected"), { target: { label: "Test host" } }]]),
  });
  return {
    ...actual,
    environmentCatalog: {
      ...actual.environmentCatalog,
      catalogValueAtom: catalogValueAtom as never,
    },
  };
});
vi.mock(import("../../editorPreferences"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    usePreferredEditor: (available: readonly EditorId[]) => {
      const [preferred, setPreferred] = actual.usePreferredEditor(available);
      const recordPreferred: typeof setPreferred = (editor) => {
        state.setPreferred(editor);
        setPreferred(editor);
      };
      return [preferred, recordPreferred] as const;
    },
  };
});
vi.mock(import("../../remoteOpen"), async (importOriginal) => ({
  ...(await importOriginal()),
  useRemoteOpenState: () => state.remote,
  useRemoteCapableEditors: () => state.clientEditors,
  useRemoteOpenHint: () => [false, state.markHintSeen] as const,
  openRemoteEditorUrl: state.openUrl,
}));

import { OpenInPicker } from "./OpenInPicker";
import type { FileManagerAction } from "./OpenInPicker.logic";
import {
  registerOpenFavoriteEditorCommand,
  useOpenFavoriteEditorShortcut,
} from "./OpenInPickerShortcut";

const primary = EnvironmentId.make("primary");
const selected = EnvironmentId.make("selected");
const editors: readonly EditorId[] = ["vscode"];

async function setup() {
  state.allowed.clear();
  state.remote = { mode: "local-exec" };
  state.clientEditors = editors;
  state.run.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.openUrl.mockReset().mockResolvedValue(true);
  state.setPreferred.mockReset();
  state.markHintSeen.mockReset();
  state.listeners.clear();
  window.localStorage.clear();

  await using stack = new AsyncDisposableStack();
  const _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
  stack.use(_platform);
  const _storage = { [Symbol.dispose]: () => window.localStorage.clear() };
  stack.use(_storage);
  // The app registers this command at startup (appInit).
  const _openFavorite = { [Symbol.dispose]: registerOpenFavoriteEditorCommand() };
  stack.use(_openFavorite);
  const screen = stack.use(await renderUi(null));
  async function renderPicker(
    availableEditors: readonly EditorId[] = editors,
    panel = false,
    { openInCwd = "/work/project", fileManagerAction = "open" as FileManagerAction } = {},
  ) {
    await act(async () => {
      for (const listener of state.listeners) listener();
      const node = (
        <OpenInPicker
          environmentId={selected}
          openFavoriteEditorShortcutLabel={null}
          availableEditors={availableEditors}
          openInCwd={openInCwd}
          fileManagerAction={fileManagerAction}
          displayMode={panel ? "panel" : "toolbar"}
          compact={!panel}
        />
      );
      await screen.rerender(node);
    });
  }

  function byLabel(label: string) {
    const element = document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
    expect(element, label).not.toBeNull();
    return element!;
  }

  const primaryButton = () => byLabel("Open file in preferred editor");
  const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

  async function click(element: HTMLElement) {
    await act(async () => element.click());
  }

  async function pressOpenFavorite(mac = false) {
    const event = new KeyboardEvent("keydown", {
      key: "o",
      ctrlKey: !mac,
      metaKey: mac,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => document.body.dispatchEvent(event));
    return event;
  }

  function FavoriteEditorFallback({ openInCwd = "/work/project" }: { openInCwd?: string }) {
    useOpenFavoriteEditorShortcut({
      enabled: true,
      environmentId: selected,
      keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
      availableEditors: editors,
      openInCwd,
    });
    return null;
  }

  const environment = stack.move();
  return {
    screen,
    renderPicker,
    byLabel,
    primaryButton,
    menuItems,
    click,
    pressOpenFavorite,
    FavoriteEditorFallback,
    [Symbol.asyncDispose]: () => environment.disposeAsync(),
  };
}
it.each(["local-exec", "remote-links"] as const)(
  "opens exactly one %s target as the file preview and workspace pickers mount and unmount",
  async (mode) => {
    await using fixture = await setup();
    const { screen, pressOpenFavorite, FavoriteEditorFallback } = fixture;
    state.allowed.add(selected);
    state.remote =
      mode === "local-exec" ? { mode } : { mode, host: { kind: "ssh-alias", host: "test-host" } };
    const mac = mode === "remote-links";
    using _platform = vi
      .spyOn(navigator, "platform", "get")
      .mockReturnValue(mac ? "MacIntel" : "Linux");
    const surfaces = ["workspace", "file", "workspace", "fallback"];

    for (const surface of surfaces) {
      const previewVisible = surface === "file";
      await act(async () => {
        await screen.rerender(
          <>
            {/* Mount the fallback first so picker priority cannot rely on listener order. */}
            <FavoriteEditorFallback />
            {surface !== "fallback" && (
              <OpenInPicker
                environmentId={selected}
                openFavoriteEditorShortcutLabel={null}
                availableEditors={editors}
                openInCwd="/work/project"
                displayMode="panel"
                enableShortcut={!previewVisible}
              />
            )}
            {previewVisible && (
              <OpenInPicker
                environmentId={selected}
                openFavoriteEditorShortcutLabel={null}
                availableEditors={editors}
                openInCwd="/work/project/README.md"
                openInCwdIsFile
                compact
              />
            )}
          </>,
        );
      });
      state.run.mockClear();
      state.openUrl.mockClear();
      const event = await pressOpenFavorite(mac);
      const cwd = previewVisible ? "/work/project/README.md" : "/work/project";
      expect.soft(event.defaultPrevented, surface).toBe(true);
      if (mode === "local-exec") {
        expect.soft(state.run, surface).toHaveBeenCalledExactlyOnceWith({
          environmentId: selected,
          input: { cwd, editor: "vscode", position: {} },
        });
        expect.soft(state.openUrl, surface).not.toHaveBeenCalled();
      } else {
        // A folder opens in its own window; a file opens at a position in the current one.
        const suffix = previewVisible ? ":1:1" : "?windowId=_blank";
        expect
          .soft(state.openUrl, surface)
          .toHaveBeenCalledExactlyOnceWith(
            `vscode://vscode-remote/ssh-remote+test-host${cwd}${suffix}`,
          );
        expect.soft(state.run, surface).not.toHaveBeenCalled();
      }
    }
  },
);

it("does not launch an editor from the fallback when the machine is unreachable", async () => {
  await using fixture = await setup();
  const { screen, pressOpenFavorite, FavoriteEditorFallback } = fixture;
  state.allowed.add(selected);
  state.remote = { mode: "remote-unavailable" };
  await act(async () => screen.rerender(<FavoriteEditorFallback />));

  await pressOpenFavorite();

  expect.soft(state.run).not.toHaveBeenCalled();
  expect.soft(state.openUrl).not.toHaveBeenCalled();
});

it.each(["local-exec", "remote-links"] as const)(
  "selects the preferred editor without launching a %s workspace",
  async (mode) => {
    await using fixture = await setup();
    const { renderPicker, byLabel, menuItems, click } = fixture;
    state.allowed.add(selected);
    state.clientEditors = ["cursor", "vscode"];
    state.remote =
      mode === "local-exec" ? { mode } : { mode, host: { kind: "ssh-alias", host: "test-host" } };
    await renderPicker(["cursor", "vscode"], true);
    byLabel("Open in Cursor");
    await click(byLabel("Open options"));
    await click(menuItems().find((item) => item.textContent?.includes("VS Code"))!);
    expect(window.localStorage.getItem("t3code:last-editor")).toBe('"vscode"');
    const openButton = byLabel("Open in VS Code");
    expect(state.run).not.toHaveBeenCalled();
    expect(state.openUrl).not.toHaveBeenCalled();

    await click(openButton);
    if (mode === "local-exec") {
      expect(state.run).toHaveBeenCalledExactlyOnceWith({
        environmentId: selected,
        input: { cwd: "/work/project", editor: "vscode", position: {} },
      });
    } else {
      expect(state.openUrl).toHaveBeenCalledExactlyOnceWith(
        "vscode://vscode-remote/ssh-remote+test-host/work/project?windowId=_blank",
      );
    }
  },
);

describe("host editor access", () => {
  it("uses the selected grant for both the button and a retained shortcut", async () => {
    await using fixture = await setup();
    const { renderPicker, byLabel, primaryButton, click, pressOpenFavorite } = fixture;
    state.allowed.add(selected);
    await renderPicker();
    // Revoke without rerendering to exercise execution-time grant checks.
    state.allowed.delete(selected);
    state.allowed.add(primary);
    await click(primaryButton());
    // The shortcut is consumed and opens nothing once the grant is gone.
    expect((await pressOpenFavorite()).defaultPrevented).toBe(true);
    expect(state.run).not.toHaveBeenCalled();
    expect(state.setPreferred).not.toHaveBeenCalled();

    await renderPicker();
    expect(primaryButton().disabled).toBe(true);
    expect(byLabel("Open options").disabled).toBe(true);
    expect((await pressOpenFavorite()).defaultPrevented).toBe(false);
  });

  it("closes an open picker on revocation and launches only after a fresh grant", async () => {
    await using fixture = await setup();
    const { renderPicker, byLabel, primaryButton, menuItems, click } = fixture;
    state.allowed.add(selected);
    await renderPicker();
    await click(byLabel("Open options"));
    expect(menuItems().length).toBeGreaterThan(0);
    state.allowed.delete(selected);
    await renderPicker();
    // The menu unmounts after its exit animation, so wait for it rather than asserting at once.
    await vi.waitFor(() => expect(menuItems()).toHaveLength(0));
    state.allowed.add(selected);
    await renderPicker();
    expect(menuItems()).toHaveLength(0);
    await click(primaryButton());
    expect(state.run).toHaveBeenCalledExactlyOnceWith({
      environmentId: selected,
      input: { cwd: "/work/project", editor: "vscode", position: {} },
    });
  });
});

it("reveals a file in the file manager instead of opening it", async () => {
  await using fixture = await setup();
  const { renderPicker, primaryButton, click } = fixture;
  state.allowed.add(selected);
  await renderPicker(["file-manager"], false, {
    openInCwd: "/work/project/README.md",
    fileManagerAction: "reveal",
  });
  await click(primaryButton());
  expect(state.run).toHaveBeenCalledExactlyOnceWith({
    environmentId: selected,
    input: {
      cwd: "/work/project/README.md",
      editor: "file-manager",
      position: {},
      reveal: true,
    },
  });
});

describe("client editor links", () => {
  it("opens an SSH editor URL without host operate permission", async () => {
    await using fixture = await setup();
    const { renderPicker, primaryButton, click } = fixture;
    state.remote = { mode: "remote-links", host: { kind: "ssh-alias", host: "test-host" } };
    await renderPicker();
    expect(primaryButton().disabled).toBe(false);
    await click(primaryButton());
    expect(state.openUrl).toHaveBeenCalledExactlyOnceWith(
      "vscode://vscode-remote/ssh-remote+test-host/work/project?windowId=_blank",
    );
    expect(state.run).not.toHaveBeenCalled();
    expect(state.markHintSeen).toHaveBeenCalledOnce();
    expect(state.setPreferred).toHaveBeenCalledExactlyOnceWith("vscode");
  });

  it("does not change preferences when the client rejects the SSH URL", async () => {
    await using fixture = await setup();
    const { renderPicker, pressOpenFavorite } = fixture;
    state.remote = { mode: "remote-links", host: { kind: "ssh-alias", host: "test-host" } };
    state.openUrl.mockResolvedValue(false);
    await renderPicker();
    const event = await pressOpenFavorite();
    expect(state.openUrl).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
    expect(state.run).not.toHaveBeenCalled();
    expect(state.setPreferred).not.toHaveBeenCalled();
    expect(state.markHintSeen).not.toHaveBeenCalled();
  });
});

describe("previewed file targets", () => {
  it("opens a file whose name ends in a number as an exact path", async () => {
    await using fixture = await setup();
    const {
      screen,
      renderPicker,
      primaryButton,
      click,
      pressOpenFavorite,
      FavoriteEditorFallback,
    } = fixture;
    state.allowed.add(selected);
    const exact = {
      environmentId: selected,
      input: { cwd: "/work/report.txt:12", editor: "vscode", position: {} },
    };

    await renderPicker(editors, false, { openInCwd: "/work/report.txt:12" });
    await click(primaryButton());
    expect(state.run).toHaveBeenLastCalledWith(exact);

    state.run.mockClear();
    await act(async () =>
      screen.rerender(<FavoriteEditorFallback openInCwd="/work/report.txt:12" />),
    );
    await pressOpenFavorite();
    expect(state.run).toHaveBeenLastCalledWith(exact);
  });
});

describe("no detected editor", () => {
  it("keeps an icon on the compact open button", async () => {
    await using fixture = await setup();
    const { renderPicker, primaryButton } = fixture;
    state.allowed.add(selected);
    state.clientEditors = [];

    await renderPicker([]);
    expect(primaryButton().querySelector("svg")).not.toBeNull();
  });
});

describe("thread pop-out windows", () => {
  it("opens the pop-out previewed file in capture phase without touching the main window", async () => {
    const popoutWindow = window.open("about:blank", "", "popup");
    expect(popoutWindow).not.toBeNull();
    using _closePopout = { [Symbol.dispose]: () => popoutWindow!.close() };
    await using fixture = await setup();
    const { screen, pressOpenFavorite, FavoriteEditorFallback } = fixture;
    state.allowed.add(selected);
    const popoutDocument = popoutWindow!.document;
    // Matches threadPopoutStore's makeNodesWithThisDocument shim for portaled pop-out content.
    Object.defineProperties(popoutDocument, {
      createElement: { value: document.createElement.bind(document) },
      createElementNS: { value: document.createElementNS.bind(document) },
      createTextNode: { value: document.createTextNode.bind(document) },
      createComment: { value: document.createComment.bind(document) },
      createDocumentFragment: { value: document.createDocumentFragment.bind(document) },
    });
    const popoutHost = document.createElement("div");
    popoutDocument.body.appendChild(popoutHost);
    const terminalLike = document.createElement("div");
    terminalLike.tabIndex = 0;
    terminalLike.addEventListener("keydown", (event) => event.stopPropagation());
    popoutDocument.body.appendChild(terminalLike);

    using _popoutCommand = {
      [Symbol.dispose]: registerOpenFavoriteEditorCommand(popoutWindow!),
    };
    await act(async () => {
      for (const listener of state.listeners) listener();
      await screen.rerender(
        <>
          <OpenInPicker
            environmentId={selected}
            openFavoriteEditorShortcutLabel={null}
            availableEditors={editors}
            openInCwd="/work/main-project"
            displayMode="toolbar"
            compact
          />
          {createPortal(
            <OwnerWindowContext value={popoutWindow!}>
              <OpenInPicker
                environmentId={selected}
                openFavoriteEditorShortcutLabel={null}
                availableEditors={editors}
                openInCwd="/work/popout-file.ts"
                openInCwdIsFile
                displayMode="toolbar"
                compact
              />
              <FavoriteEditorFallback openInCwd="/work/popout-workspace" />
            </OwnerWindowContext>,
            popoutHost,
          )}
        </>,
      );
    });

    const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
    const pressInPopout = async (target: EventTarget) => {
      const event = new PopoutKeyboardEvent("keydown", {
        key: "o",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => target.dispatchEvent(event));
      return event;
    };

    const bodyEvent = await pressInPopout(popoutDocument.body);
    expect(bodyEvent.defaultPrevented).toBe(true);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenLastCalledWith({
      environmentId: selected,
      input: { cwd: "/work/popout-file.ts", editor: "vscode", position: {} },
    });

    state.run.mockClear();
    const terminalEvent = await pressInPopout(terminalLike);
    expect(terminalEvent.defaultPrevented).toBe(true);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenLastCalledWith({
      environmentId: selected,
      input: { cwd: "/work/popout-file.ts", editor: "vscode", position: {} },
    });

    state.run.mockClear();
    const mainEvent = await pressOpenFavorite();
    expect(mainEvent.defaultPrevented).toBe(true);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenLastCalledWith({
      environmentId: selected,
      input: { cwd: "/work/main-project", editor: "vscode", position: {} },
    });
  });
});
