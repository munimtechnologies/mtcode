import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, vi } from "vite-plus/test";

const {
  appendSwitchMock,
  getSwitchValueMock,
  hasSwitchMock,
  registerSchemesMock,
  setDesktopNameMock,
  setNameMock,
  mkdirSyncMock,
  writeFileSyncMock,
  copyFileSyncMock,
  execFileSyncMock,
  readFileSyncMock,
  symlinkSyncMock,
  readlinkSyncMock,
} = vi.hoisted(() => ({
  appendSwitchMock: vi.fn(),
  getSwitchValueMock: vi.fn(),
  hasSwitchMock: vi.fn(),
  registerSchemesMock: vi.fn(),
  setDesktopNameMock: vi.fn(),
  setNameMock: vi.fn(),
  mkdirSyncMock: vi.fn(),
  writeFileSyncMock: vi.fn(),
  copyFileSyncMock: vi.fn(),
  execFileSyncMock: vi.fn(),
  readFileSyncMock: vi.fn(),
  symlinkSyncMock: vi.fn(),
  readlinkSyncMock: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    on: vi.fn(),
    once: vi.fn(),
    setDesktopName: setDesktopNameMock,
    setName: setNameMock,
    getVersion: () => "0.0.37",
    isPackaged: true,
    getAppPath: () => "/tmp/.mount_T3/resources/app.asar",
    commandLine: {
      appendSwitch: appendSwitchMock,
      getSwitchValue: getSwitchValueMock,
      hasSwitch: hasSwitchMock,
    },
  },
  protocol: {
    registerSchemesAsPrivileged: registerSchemesMock,
  },
}));

vi.mock("node:fs", () => ({
  readFileSync: readFileSyncMock,
  existsSync: () => false,
  mkdirSync: mkdirSyncMock,
  writeFileSync: writeFileSyncMock,
  copyFileSync: copyFileSyncMock,
  symlinkSync: symlinkSyncMock,
  readlinkSync: readlinkSyncMock,
}));

vi.mock("node:child_process", () => ({
  execFileSync: execFileSyncMock,
}));

import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";

// Fork entry/desktop names come from the runtime distro, not upstream's reverse-DNS default.
const iconPath = "/xdg/icons/t3code.desktop.png";
const desktopEntryPath = "/xdg/applications/t3code.desktop";

const layerPrimaryLinuxStartup = (config: Record<string, string>) =>
  Layer.effectDiscard(DesktopPreReadyPlatform.configureAfterSingleInstanceLock()).pipe(
    Layer.provide(DesktopPreReadyPlatform.layer),
    Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
    Layer.provide(Layer.succeed(HostProcess.HomeDirectory, "/home/alice")),
    Layer.provide(DesktopConfig.layerTest(config)),
  );

describe("DesktopPreReadyPlatform", () => {
  beforeEach(() => {
    appendSwitchMock.mockReset();
    getSwitchValueMock.mockReset();
    hasSwitchMock.mockReset();
    registerSchemesMock.mockReset();
    setDesktopNameMock.mockReset();
    setNameMock.mockReset();
    mkdirSyncMock.mockReset();
    writeFileSyncMock.mockReset();
    copyFileSyncMock.mockReset();
    execFileSyncMock.mockReset();
    readFileSyncMock.mockReset().mockReturnValue("{}");
    symlinkSyncMock.mockReset();
    readlinkSyncMock.mockReset();
  });

  it.effect(
    "does not write the Linux desktop entry, icon, URL handler, or scale factor before acquiring the single-instance lock",
    () => {
      vi.stubEnv("VITE_DEV_SERVER_URL", "");
      vi.stubEnv("T3CODE_HOME", "/home/alice/.t3-desktop");
      hasSwitchMock.mockImplementation((name: string) => name === "force-device-scale-factor");
      getSwitchValueMock.mockImplementation((name: string) =>
        name === "force-device-scale-factor" ? "2.5" : "",
      );

      return Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            DesktopPreReadyPlatform.layer.pipe(
              Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
              Layer.provide(Layer.succeed(HostProcess.HomeDirectory, "/home/alice")),
              Layer.provide(
                DesktopConfig.layerTest({
                  XDG_DATA_HOME: "/xdg",
                  APPIMAGE: "/Applications/T3-Code-Nightly.AppImage",
                  APPIMAGE_SILENT_INSTALL: "true",
                  T3CODE_HOME: "/home/alice/.t3-desktop",
                }),
              ),
            ),
          );
          assert.equal(mkdirSyncMock.mock.calls.length, 0);
          assert.equal(writeFileSyncMock.mock.calls.length, 0);
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
    },
  );

  it.effect.each([
    { previousEntry: undefined, label: "missing" },
    { previousEntry: 'Exec="/Applications/deleted-previous.AppImage" %U', label: "stale" },
  ])("prepares a $label Linux desktop entry before startup yields", ({ previousEntry }) => {
    vi.stubEnv("VITE_DEV_SERVER_URL", "");
    getSwitchValueMock.mockReturnValue("");
    let desktopName = "t3code.desktop";
    let desktopEntry = previousEntry;
    let iconInstalled = false;
    let handler: string | undefined;
    const iconSource = "/tmp/.mount_T3/resources/app.asar/apps/desktop/prod-resources/icon.png";
    const iconBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    readFileSyncMock.mockImplementation((path: string) => {
      if (path === iconSource) return iconBytes;
      return "{}";
    });
    setDesktopNameMock.mockImplementation((name: string) => {
      desktopName = name;
    });
    writeFileSyncMock.mockImplementation((path: string, contents: string | Buffer) => {
      if (path === desktopEntryPath) desktopEntry = String(contents);
      if (path === "/xdg/t3code/open-url") handler = String(contents);
      if (path === iconPath) iconInstalled = Buffer.compare(Buffer.from(contents), iconBytes) === 0;
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const portalIdentity = Promise.resolve().then(() => ({
          desktopName,
          desktopEntry,
          iconInstalled,
          handler,
        }));
        yield* Layer.build(
          layerPrimaryLinuxStartup({
            XDG_DATA_HOME: "/xdg",
            APPIMAGE: "/Applications/current.AppImage",
            T3CODE_HOME: " ~/.t3-desktop ",
          }),
        );
        const identity = yield* Effect.promise(() => portalIdentity);
        // Fork entry/desktop names come from the runtime distro, not
        // upstream's reverse-DNS default; branding carries no channel suffix.
        assert.equal(identity.desktopName, "t3code.desktop");
        assert.include(identity.desktopEntry ?? "", "Exec=/xdg/t3code/open-url %U");
        assert.include(identity.handler ?? "", "app='/Applications/current.AppImage'");
        assert.include(identity.handler ?? "", "T3CODE_HOME='/home/alice/.t3-desktop'");
        assert.include(identity.desktopEntry ?? "", "Name=T3 Code\n");
        assert.include(identity.desktopEntry ?? "", "StartupNotify=true");
        assert.include(identity.desktopEntry ?? "", "MimeType=x-scheme-handler/t3code;");
        assert.include(identity.desktopEntry ?? "", `Icon=${iconPath}`);
        assert.equal(
          copyFileSyncMock.mock.calls.length,
          0,
          "icon must not be copied out of the app bundle",
        );
        assert.isTrue(identity.iconInstalled, "icon must be written from the bundled bytes");
      }),
    ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
  });

  it.effect.each([{ relaunchedByUpdater: "true", restored: true }])(
    "restores the versioned AppImage path an update removed (updater relaunch: $relaunchedByUpdater)",
    ({ relaunchedByUpdater, restored }) => {
      vi.stubEnv("VITE_DEV_SERVER_URL", "");
      getSwitchValueMock.mockReturnValue("");
      const entryPath = desktopEntryPath;
      const files = new Map([[entryPath, "Exec=/Applications/T3-Code-0.1.8-x86_64.AppImage %U\n"]]);
      readFileSyncMock.mockImplementation((path: string) => files.get(path) ?? "{}");
      writeFileSyncMock.mockImplementation((path: string, contents: string | Buffer) => {
        files.set(path, String(contents));
      });

      return Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            layerPrimaryLinuxStartup({
              XDG_DATA_HOME: "/xdg",
              APPIMAGE: "/Applications/T3-Code-x86_64.AppImage",
              APPIMAGE_SILENT_INSTALL: relaunchedByUpdater,
            }),
          );
          assert.deepEqual(
            symlinkSyncMock.mock.calls,
            restored
              ? [["T3-Code-x86_64.AppImage", "/Applications/T3-Code-0.1.8-x86_64.AppImage"]]
              : [],
          );
          assert.include(
            files.get("/xdg/t3code/open-url"),
            "app='/Applications/T3-Code-x86_64.AppImage'",
          );
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
    },
  );

  it.effect.each(["darwin", "win32"] as const)("leaves device scaling alone on %s", (platform) => {
    readFileSyncMock.mockReturnValue("1.75");
    hasSwitchMock.mockImplementation((name: string) => name === "force-device-scale-factor");
    getSwitchValueMock.mockImplementation((name: string) =>
      name === "force-device-scale-factor" ? "2" : "",
    );

    return Effect.gen(function* () {
      yield* DesktopPreReadyPlatform.make;
      assert.deepEqual(readFileSyncMock.mock.calls, []);
      assert.deepEqual(writeFileSyncMock.mock.calls, []);
      assert.isFalse(
        appendSwitchMock.mock.calls.some(([name]) => name === "force-device-scale-factor"),
      );
    }).pipe(Effect.provideService(HostProcess.Platform, platform));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.effect("preserves an explicit Linux password-store switch", () => {
    hasSwitchMock.mockImplementation((switchName) => switchName === "password-store");
    getSwitchValueMock.mockReturnValue(" basic ");

    return Effect.gen(function* () {
      const options = yield* DesktopPreReadyPlatform.DesktopPreReadyElectronOptions;

      assert.equal(options.linuxPasswordStoreCommandLine, "basic");
      assert.isFalse(appendSwitchMock.mock.calls.some(([name]) => name === "password-store"));
    }).pipe(
      Effect.provide(
        DesktopPreReadyPlatform.layer.pipe(
          Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
        ),
      ),
    );
  });

  it("detects --version and -V as whole-token version requests", () => {
    assert.isTrue(DesktopPreReadyPlatform.isVersionRequest(["--version"]));
    assert.isTrue(DesktopPreReadyPlatform.isVersionRequest(["-V"]));
    assert.isFalse(DesktopPreReadyPlatform.isVersionRequest(["--no-sandbox"]));
    assert.isFalse(DesktopPreReadyPlatform.isVersionRequest(["--version=1"]));
    assert.isFalse(DesktopPreReadyPlatform.isVersionRequest(["--version-foo"]));
    assert.isFalse(DesktopPreReadyPlatform.isVersionRequest(["-v"]));
    assert.isFalse(DesktopPreReadyPlatform.isVersionRequest([]));
  });

  it("writes a version line to stdout synchronously and swallows EPIPE", () => {
    const writes: Array<{ fd: number; data: string }> = [];
    DesktopPreReadyPlatform.writeStdoutLineSync("1.2.3", (fd, data) => {
      writes.push({ fd, data });
    });
    assert.deepEqual(writes, [{ fd: 1, data: "1.2.3\n" }]);

    DesktopPreReadyPlatform.writeStdoutLineSync("1.2.3", () => {
      throw Object.assign(new Error("broken pipe"), { code: "EPIPE" });
    });

    try {
      DesktopPreReadyPlatform.writeStdoutLineSync("1.2.3", () => {
        throw Object.assign(new Error("bad fd"), { code: "EBADF" });
      });
      assert.fail("expected EBADF to propagate");
    } catch (error) {
      assert.equal((error as NodeJS.ErrnoException).code, "EBADF");
    }
  });
  // The window class follows the desktop name, which must match StartupWMClass.
  it.effect("names the packaged Linux desktop entry without a --class switch", () =>
    Effect.gen(function* () {
      vi.stubEnv("VITE_DEV_SERVER_URL", "");
      hasSwitchMock.mockReturnValue(false);

      const preReadyLayer = DesktopPreReadyPlatform.layer.pipe(
        Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
      );
      const options = yield* DesktopPreReadyPlatform.DesktopPreReadyElectronOptions.pipe(
        Effect.provide(preReadyLayer),
      );

      assert.equal(options.linux?.linuxDesktopEntryName, "t3code.desktop");
      assert.isFalse(appendSwitchMock.mock.calls.some(([name]) => name === "class"));
    }),
  );

  it.effect.each(["linux", "darwin", "win32"] as const)(
    // MT Code builds always shipped under their packaged productName, so the
    // safeStorage key keeps that name instead of a "T3 Code (Alpha)" pin.
    "keeps the packaged %s encryption identity before startup yields",
    (platform) => {
      getSwitchValueMock.mockReturnValue("");
      let appName = "MT Code";
      setNameMock.mockImplementation((name: string) => {
        appName = name;
      });
      return Effect.scoped(
        Effect.gen(function* () {
          const nameBeforeYield = Promise.resolve().then(() => appName);
          yield* Layer.build(
            DesktopPreReadyPlatform.layer.pipe(
              Layer.provide(Layer.succeed(HostProcess.Platform, platform)),
            ),
          );
          assert.equal(yield* Effect.promise(() => nameBeforeYield), "MT Code");
          assert.equal(setNameMock.mock.calls.length, 0);
        }),
      );
    },
  );

  it.effect("keeps startup available when the early desktop entry cannot be written", () => {
    getSwitchValueMock.mockReturnValue("");
    mkdirSyncMock.mockImplementation(() => {
      throw new Error("read-only filesystem");
    });

    return DesktopPreReadyPlatform.make.pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.asVoid,
    );
  });

  it.effect("still prepares the portal entry when the bundled icon cannot be read", () => {
    getSwitchValueMock.mockReturnValue("");
    readFileSyncMock.mockImplementation((path: string) => {
      if (path.endsWith("/icon.png")) throw new Error("missing bundled icon");
      return "{}";
    });
    return Effect.gen(function* () {
      yield* DesktopPreReadyPlatform.make;
      const contents = writeFileSyncMock.mock.calls.find(([path]) =>
        String(path).endsWith(".desktop"),
      )?.[1];
      assert.include(contents, "MimeType=x-scheme-handler/t3code;");
      assert.include(contents, "Icon=");
      assert.equal(setDesktopNameMock.mock.calls.length, 1);
    }).pipe(Effect.provideService(HostProcess.Platform, "linux"));
  });

  it.effect("keeps the .deb entry on the link a running instance registered", () => {
    vi.stubEnv("VITE_DEV_SERVER_URL", "");
    getSwitchValueMock.mockReturnValue("");
    const execPath = process.execPath;
    process.execPath = "/opt/T3 Code (Beta)/t3code";
    readlinkSyncMock.mockReturnValue(process.execPath);

    return Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(layerPrimaryLinuxStartup({ XDG_DATA_HOME: "/xdg" }));
        const entry = writeFileSyncMock.mock.calls.find(([path]) => path.endsWith(".desktop"))?.[1];
        assert.include(String(entry), "Exec=/xdg/t3code/t3code %U");
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          process.execPath = execPath;
          vi.unstubAllEnvs();
        }),
      ),
    );
  });

  it.effect("ignores a relative XDG_DATA_HOME for the Linux desktop entry", () => {
    vi.stubEnv("VITE_DEV_SERVER_URL", "");
    getSwitchValueMock.mockReturnValue("");

    return Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(layerPrimaryLinuxStartup({ XDG_DATA_HOME: "data" }));
        const entryPath = writeFileSyncMock.mock.calls.find(([path]) =>
          path.endsWith(".desktop"),
        )?.[0];
        assert.equal(entryPath, "/home/alice/.local/share/applications/t3code.desktop");
      }),
    ).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())));
  });
});
