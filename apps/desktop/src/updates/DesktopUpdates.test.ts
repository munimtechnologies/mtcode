import { assert, describe, it } from "@effect/vitest";
import { DESKTOP_UPDATE_RESTART_MARKER_FILE } from "@t3tools/contracts/desktopBootstrap";
import { DesktopUpdateStateSchema } from "@t3tools/contracts/ipc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopUpdatePolicy from "./DesktopUpdatePolicy.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { makeHarness, type UpdatesHarnessOptions } from "./updatesTestHarness.ts";

// Personal fork: update-available / update-downloaded handlers auto-download and
// auto-install, which chain extra promise callbacks, so a bare yieldNow is not
// enough to observe the settled state.
const flushCallbacks = Effect.promise(() => Promise.resolve()).pipe(Effect.asVoid);

const encodeUpdateState = Schema.encodeEffect(DesktopUpdateStateSchema);

// Subscribes before emitting, so the state the emit publishes is the one awaited, not a scheduler yield.
const nextPublishedState = (emit: () => void) =>
  Effect.gen(function* () {
    const updates = yield* DesktopUpdates.DesktopUpdates;
    const { changes } = yield* updates.subscribe;
    const published = yield* Stream.runHead(changes).pipe(Effect.forkChild);
    emit();
    yield* Fiber.join(published);
    return yield* updates.getState;
  });

describe("DesktopUpdates", () => {
  it.effect("updates dpkg-owned Linux installs but leaves repackaged copies off", () =>
    Effect.gen(function* () {
      const linuxState = (options: UpdatesHarnessOptions) =>
        Effect.scoped(
          Effect.gen(function* () {
            const updates = yield* DesktopUpdates.DesktopUpdates;
            const desktopState = yield* DesktopState.DesktopState;
            yield* updates.configure;
            return {
              state: yield* updates.getState,
              canInstallUpdates: yield* Ref.get(desktopState.canInstallUpdates),
            };
          }),
        ).pipe(Effect.provide(makeHarness({ platform: "linux", ...options }).layer));

      const listed = yield* linuxState({
        packageType: "deb\n",
        dpkgFileList: "/usr/share/doc/t3code\n/opt/T3 Code/t3code\n",
      });
      assert.equal(listed.state.status, "idle");
      assert.isTrue(listed.canInstallUpdates);

      const deb = yield* linuxState({ packageType: "deb\n", dpkgSearchFinds: true });
      assert.equal(deb.state.status, "idle");
      assert.isTrue(deb.canInstallUpdates);

      const repackaged = yield* linuxState({
        packageType: "deb\n",
        dpkgFileList: "/opt/T3 Code (Nightly)/t3code\n",
      });
      assert.equal(repackaged.state.status, "disabled");
      assert.isFalse(repackaged.canInstallUpdates);

      const unmarked = yield* linuxState({ dpkgSearchFinds: true });
      assert.equal(unmarked.state.status, "disabled");
      assert.isFalse(unmarked.canInstallUpdates);
    }),
  );

  it.effect("checks an extracted AppImage without allowing a local or remote install", () => {
    const harness = makeHarness({
      platform: "linux",
      extractedAppImage: true,
      beforeSetUpdateChannel: Effect.void,
    });
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        const desktop = yield* DesktopState.DesktopState;
        assert.isFalse(yield* Ref.get(desktop.canInstallUpdates));
        assert.isTrue((yield* updates.check("menu")).checked);
        const offer = yield* nextPublishedState(() =>
          harness.emit("update-available", { version: "1.2.4" }),
        );
        assert.equal(offer.status, "manual");
        assert.equal(offer.availableVersion, "1.2.4");
        assert.isFalse(offer.enabled);
        assert.isFalse((yield* updates.download).accepted);
        assert.isFalse((yield* updates.install).accepted);
        assert.equal(harness.downloadCount(), 0);
        assert.equal(harness.quitAndInstalls(), 0);
        const withdrawn = yield* nextPublishedState(() => harness.emit("update-not-available", {}));
        assert.equal(withdrawn.status, "up-to-date");
        assert.isNull(withdrawn.availableVersion);

        // A manual install only saves the track. There is no guarded reinstall or release floor.
        yield* updates.setChannel("nightly");
        const nightly = yield* nextPublishedState(() =>
          harness.emit("update-available", { version: "1.2.4-nightly.20261213.1" }),
        );
        assert.equal(nightly.status, "manual");
        assert.equal(nightly.channel, "nightly");
        assert.isFalse(harness.checkAllowedDowngrade.at(-1));
        const none = yield* nextPublishedState(() => harness.emit("update-not-available", {}));
        assert.equal(none.status, "up-to-date");
      }),
    ).pipe(Effect.provide(harness.layer));
  });

  it.effect("subscribe delivers the latest state plus subsequent changes", () => {
    const harness = makeHarness();

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        const { latest, changes } = yield* updates.subscribe;
        assert.equal(latest.status, "idle");

        const nextState = yield* Stream.runHead(changes).pipe(Effect.forkChild);
        yield* flushCallbacks;
        harness.emit("update-available", { version: "1.2.4" });
        yield* flushCallbacks;

        const observed = yield* Fiber.join(nextState);
        assert.equal(Option.getOrThrow(observed).status, "available");
        assert.equal(Option.getOrThrow(observed).availableVersion, "1.2.4");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("re-checks an offered update without announcing it again", () => {
    // Personal fork: update-downloaded auto-installs; fail that install so the offer stays.
    const harness = makeHarness({
      quitAndInstall: Effect.fail(
        new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
          channel: "latest",
          isSilent: true,
          isForceRunAfter: true,
          cause: new Error("installer refused"),
        }),
      ),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        harness.emit("update-available", {
          version: "1.2.4",
          releaseNotes: "## What's changed\n- fix: queued update",
        });
        yield* flushCallbacks;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;
        assert.equal(harness.quitAndInstalls(), 1);
        const downloadedStates = harness.sentStates.length;

        const result = yield* updates.check("poll");
        assert.isTrue(result.checked);
        harness.emit("update-available", { version: "1.2.4" });
        yield* flushCallbacks;
        assert.equal(harness.sentStates.length, downloadedStates);

        const unchangedState = yield* updates.getState;
        assert.equal(unchangedState.downloadedVersion, "1.2.4");
        assert.deepEqual(unchangedState.releaseNotes, [
          { version: "1.2.4", items: ["fix: queued update"], totalItems: 1 },
        ]);
        assert.equal(harness.downloadCount(), 1);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("updates and broadcasts state from updater events", () => {
    const harness = makeHarness();

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        harness.emit("update-available", { version: "1.2.4" });
        yield* flushCallbacks;

        const state = yield* updates.getState;
        // Auto-download starts immediately; mock downloadUpdate resolves without an
        // update-downloaded event, so status stays at downloading.
        assert.equal(state.status, "downloading");
        assert.equal(state.availableVersion, "1.2.4");
        assert.isNotNull(state.checkedAt);
        assert.equal(harness.sentStates.at(-1)?.status, "downloading");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("auto-downloads an update announced while its check still runs", () =>
    Effect.gen(function* () {
      // electron-updater emits update-available from inside checkForUpdates,
      // while the check still holds the action reservation.
      const checkStarted = yield* Deferred.make<void>();
      const releaseCheck = yield* Deferred.make<void>();
      const harness = makeHarness({
        checkForUpdates: Deferred.succeed(checkStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseCheck)),
        ),
      });

      yield* Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          const checkFiber = yield* updates.check("manual").pipe(Effect.forkScoped);
          yield* Deferred.await(checkStarted);
          harness.emit("update-available", { version: "1.2.4" });
          yield* flushCallbacks;

          yield* Deferred.succeed(releaseCheck, undefined);
          yield* Fiber.join(checkFiber);
          yield* flushCallbacks;

          const state = yield* updates.getState;
          assert.equal(state.status, "downloading");
          assert.equal(state.availableVersion, "1.2.4");
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    }),
  );

  it.effect("enables full changelog release notes on latest and nightly", () => {
    const harness = makeHarness();

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        // MT Code / latest still needs release notes for the update hover.
        assert.equal(harness.fullChangelog(), true);

        // Crossing tracks offers builds only at or above the switch's checked release.
        yield* updates.setChannel("nightly", { minimumVersion: "1.2.4-nightly.20260709.760" });
        assert.equal(harness.fullChangelog(), true);

        harness.emit("update-available", {
          version: "1.2.4-nightly.20260709.766",
          releaseNotes: [
            {
              version: "1.2.4-nightly.20260709.766",
              note: `<h2>What's Changed</h2><ul><li>feat(client): persist offline environment data by <a>@juliusmarminge</a> in <a>#3795</a></li></ul><h2>Full Changelog</h2>`,
            },
            {
              version: "1.2.4-nightly.20260709.765",
              note: "- [codex] Upgrade Clerk stack by @juliusmarminge in #3821",
            },
            { version: "1.2.4-nightly.20260709.764", note: "- Change 764" },
            { version: "1.2.4-nightly.20260709.763", note: "- Change 763" },
            { version: "1.2.4-nightly.20260709.762", note: "- Change 762" },
            { version: "1.2.4-nightly.20260709.761", note: "- Change 761" },
            { version: "1.2.4-nightly.20260709.760", note: "- Change 760" },
          ],
        });
        yield* flushCallbacks;

        const state = yield* updates.getState;
        assert.equal(state.status, "downloading");
        assert.deepEqual(state.releaseNotes, [
          {
            version: "1.2.4-nightly.20260709.766",
            items: ["feat(client): persist offline environment data by @juliusmarminge in #3795"],
            totalItems: 1,
            releasedAt: "2026-07-09",
          },
          {
            version: "1.2.4-nightly.20260709.765",
            items: ["[codex] Upgrade Clerk stack by @juliusmarminge in #3821"],
            totalItems: 1,
            releasedAt: "2026-07-09",
          },
          {
            version: "1.2.4-nightly.20260709.764",
            items: ["Change 764"],
            totalItems: 1,
            releasedAt: "2026-07-09",
          },
          {
            version: "1.2.4-nightly.20260709.763",
            items: ["Change 763"],
            totalItems: 1,
            releasedAt: "2026-07-09",
          },
          {
            version: "1.2.4-nightly.20260709.762",
            items: ["Change 762"],
            totalItems: 1,
            releasedAt: "2026-07-09",
          },
          {
            version: "1.2.4-nightly.20260709.761",
            items: ["Change 761"],
            totalItems: 1,
            releasedAt: "2026-07-09",
          },
        ]);
        assert.equal(state.omittedReleaseCount, 1);
        assert.deepEqual(harness.sentStates.at(-1)?.releaseNotes, state.releaseNotes);
        assert.equal(harness.sentStates.at(-1)?.omittedReleaseCount, 1);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("broadcasts latest-channel release notes for the update hover", () => {
    const harness = makeHarness();

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        // Notes arrive oldest-first (the publish script uses `git log --reverse`)
        // and the updater shows newest-first.
        harness.emit("update-available", {
          version: "0.0.37",
          releaseNotes:
            "## What's changed\n- feat: show update changelog on hover\n- fix: clean Computer Use tab groups",
        });
        yield* flushCallbacks;

        const state = yield* updates.getState;
        assert.equal(state.channel, "latest");
        assert.deepEqual(state.releaseNotes, [
          {
            version: "0.0.37",
            items: ["fix: clean Computer Use tab groups", "feat: show update changelog on hover"],
            totalItems: 2,
          },
        ]);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("does not poll for another update while automatically restarting", () => {
    const harness = makeHarness();
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;
        assert.isFalse((yield* updates.check("poll")).checked);
        assert.equal(harness.quitAndInstalls(), 1);
        assert.equal((yield* updates.getState).downloadedVersion, "1.2.4");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("auto-downloads an available update once its check finishes", () => {
    const checkStarted = Deferred.makeUnsafe<void>();
    const releaseCheck = Deferred.makeUnsafe<void>();
    const harness = makeHarness({
      // electron-updater reports update-available while the check is running.
      checkForUpdates: Effect.sync(() =>
        harness.emit("update-available", {
          version: "1.2.4",
          files: [{ url: "T3-Code-1.2.4.zip", sha512: "sha-1.2.4" }],
        }),
      ).pipe(
        Effect.andThen(Deferred.succeed(checkStarted, undefined)),
        Effect.andThen(Deferred.await(releaseCheck)),
      ),
      downloadUpdate: Effect.sync(() => harness.emit("update-downloaded", { version: "1.2.4" })),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        const check = yield* Effect.forkChild(updates.check("startup"));
        yield* Deferred.await(checkStarted);
        yield* flushCallbacks;
        assert.equal(harness.downloadCount(), 0);
        assert.equal((yield* updates.getState).status, "available");

        yield* Deferred.succeed(releaseCheck, undefined);
        yield* Fiber.join(check);
        yield* flushCallbacks;

        assert.equal(harness.downloadCount(), 1);
        assert.equal((yield* updates.getState).downloadedVersion, "1.2.4");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("auto-downloads an available update without a click", () => {
    const harness = makeHarness();

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-available", {
          version: "1.2.5",
          files: [{ url: "T3-Code-1.2.5.zip", sha512: "release-sha" }],
        });
        yield* flushCallbacks;

        assert.equal(harness.downloadCount(), 1);
        assert.equal((yield* updates.getState).status, "downloading");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect.each(["quitting", "newer release", "no longer available"] as const)(
    "abandons a pending auto-download after %s",
    (change) => {
      const checkStarted = Deferred.makeUnsafe<void>();
      const releaseCheck = Deferred.makeUnsafe<void>();
      const harness = makeHarness({
        checkForUpdates: Effect.sync(() =>
          harness.emit("update-available", {
            version: "1.2.4",
            files: [{ url: "T3-Code-1.2.4.zip", sha512: "cached-release" }],
          }),
        ).pipe(
          Effect.andThen(Deferred.succeed(checkStarted, undefined)),
          Effect.andThen(Deferred.await(releaseCheck)),
        ),
      });

      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          const check = yield* Effect.forkChild(updates.check("startup"));
          yield* Deferred.await(checkStarted);
          yield* flushCallbacks;
          assert.equal((yield* updates.getState).status, "available");
          assert.equal(harness.downloadCount(), 0);

          if (change === "quitting") {
            const desktop = yield* DesktopState.DesktopState;
            yield* Ref.set(desktop.quitting, true);
          } else if (change === "newer release") {
            harness.emit("update-available", {
              version: "1.2.5",
              files: [{ url: "T3-Code-1.2.5.zip", sha512: "new-release" }],
            });
          } else {
            harness.emit("update-not-available");
          }
          yield* flushCallbacks;
          yield* Deferred.succeed(releaseCheck, undefined);
          yield* Fiber.join(check);
          yield* flushCallbacks;

          const state = yield* updates.getState;
          if (change === "newer release") {
            // Only the newer release downloads; the stale 1.2.4 attempt is dropped.
            assert.equal(harness.downloadCount(), 1);
            assert.equal(state.availableVersion, "1.2.5");
            assert.equal(state.status, "downloading");
          } else {
            assert.equal(harness.downloadCount(), 0);
            assert.equal(state.status, change === "quitting" ? "available" : "up-to-date");
          }
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    },
  );

  it.effect("preserves a queued installer when the feed has no update", () => {
    const harness = makeHarness();

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        harness.emit("update-available", {
          version: "1.2.4",
          releaseNotes: "## What's changed\n- fix: queued update",
        });
        yield* flushCallbacks;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        yield* updates.check("poll");
        harness.emit("update-not-available");
        yield* flushCallbacks;

        const state = yield* updates.getState;
        assert.equal(state.status, "downloaded");
        assert.equal(state.availableVersion, "1.2.4");
        assert.equal(state.downloadedVersion, "1.2.4");
        assert.deepEqual(state.releaseNotes, [
          { version: "1.2.4", items: ["fix: queued update"], totalItems: 1 },
        ]);
        assert.equal(state.omittedReleaseCount, 0);
        assert.equal(state.downloadPercent, 100);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  // Personal fork: upstream's startup download waits for a click to install; here it installs.
  it.effect("downloads on startup and installs without a click", () => {
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: "1.2.4" })),
      downloadUpdate: Effect.sync(() => harness.emit("update-downloaded", { version: "1.2.4" })),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const desktopState = yield* DesktopState.DesktopState;
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        yield* TestClock.adjust("15 seconds");
        yield* flushCallbacks;
        assert.equal(harness.checkCount(), 1);
        assert.equal(harness.downloadCount(), 1);
        assert.equal((yield* updates.getState).downloadedVersion, "1.2.4");
        assert.equal(harness.quitAndInstalls(), 1);
        assert.isTrue(yield* Ref.get(desktopState.quitting));

        // The restarting app polls no more.
        yield* TestClock.adjust("1 hour");
        assert.equal(harness.checkCount(), 1);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("MT Code still updates by itself on a laptop", () => {
    const harness = makeHarness({
      alwaysOn: false,
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: "1.2.4" })),
      downloadUpdate: Effect.sync(() => harness.emit("update-downloaded", { version: "1.2.4" })),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* TestClock.adjust("15 seconds");
        yield* flushCallbacks;
        assert.equal(harness.downloadCount(), 1);
        assert.equal(harness.quitAndInstalls(), 1);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("offers but does not download in the background on a metered network", () => {
    const harness = makeHarness({
      metered: true,
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: "1.2.4" })),
      downloadUpdate: Effect.sync(() => harness.emit("update-downloaded", { version: "1.2.4" })),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        yield* TestClock.adjust("15 seconds");
        harness.emit("resume");
        yield* TestClock.adjust("1 hour");
        assert.equal(harness.checkCount(), 3);
        assert.equal(harness.downloadCount(), 0);
        assert.equal((yield* updates.getState).availableVersion, "1.2.4");

        assert.isTrue((yield* updates.download).completed);
        assert.equal(harness.downloadCount(), 1);
        assert.equal((yield* updates.getState).downloadedVersion, "1.2.4");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("limits retries for alternating failed offers across restarts", () => {
    let version = "1.2.4";
    const harness = makeHarness({
      platform: "win32",
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version })),
      downloadUpdate: Effect.fail(
        new ElectronUpdater.ElectronUpdaterDownloadUpdateError({
          channel: "latest",
          cause: new Error("Invalid signature"),
        }),
      ),
    });
    const wake = (offer: string) =>
      Effect.gen(function* () {
        version = offer;
        harness.emit("resume");
        yield* TestClock.adjust("15 seconds");
      });
    const startup = Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* TestClock.adjust("15 seconds");
      assert.equal((yield* updates.getState).status, "available");
      return updates;
    });
    return Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* startup;
          yield* wake("1.2.4");
          yield* wake("1.2.5");
          yield* wake("1.2.4");
          assert.equal(harness.checkCount(), 4);
          assert.equal(harness.downloadCount(), 2);
        }),
      ).pipe(Effect.provide(harness.layer));

      // Rebuild the service with the same files, as on a relaunch.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* startup;
          assert.equal(harness.downloadCount(), 2);
          yield* TestClock.adjust("23 hours");
          assert.equal(harness.downloadCount(), 2);
          yield* TestClock.adjust("1 hour");
          assert.equal(harness.downloadCount(), 3);
          yield* TestClock.adjust("25 hours");
          assert.equal(harness.downloadCount(), 3);
          assert.isTrue((yield* updates.getState).canRetry);
          assert.isFalse((yield* updates.download).completed);
          assert.equal(harness.downloadCount(), 4);
          yield* wake("1.2.6");
          assert.equal(harness.downloadCount(), 5);
        }),
      ).pipe(Effect.provide(harness.layer));
    }).pipe(Effect.provide(TestClock.layer()));
  });

  it.effect("retries an interrupted transfer after a day without installing", () => {
    const version = "1.2.4";
    const harness = makeHarness({
      platform: "win32",
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version })),
      downloadUpdate: Effect.suspend(() =>
        harness.downloadCount() === 1
          ? Effect.never
          : Effect.sync(() => harness.emit("update-downloaded", { version })),
      ),
    });
    const startup = Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* TestClock.adjust("15 seconds");
      return updates;
    });
    return Effect.gen(function* () {
      yield* Effect.scoped(startup).pipe(Effect.provide(harness.layer));
      assert.equal(harness.downloadCount(), 1);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* startup;
          assert.equal(harness.downloadCount(), 1);
          yield* TestClock.adjust("24 hours");
          assert.equal(harness.downloadCount(), 2);
          assert.equal((yield* updates.getState).downloadedVersion, version);
          // Personal fork: a finished auto-download installs itself.
          assert.equal(harness.quitAndInstalls(), 1);
        }),
      ).pipe(Effect.provide(harness.layer));
    }).pipe(Effect.provide(TestClock.layer()));
  });

  it.effect("keeps an offered update and retries once when a poll fails", () => {
    let online = true;
    const harness = makeHarness({
      checkForUpdates: Effect.suspend(() =>
        online
          ? Effect.void
          : Effect.fail(
              new ElectronUpdater.ElectronUpdaterCheckForUpdatesError({
                channel: null,
                cause: new Error("net::ERR_INTERNET_DISCONNECTED"),
              }),
            ),
      ),
      // Personal fork: an offer auto-downloads, and polls skip while downloading. Fail that
      // download so the offer stays available for the polls under test.
      downloadUpdate: Effect.fail(
        new ElectronUpdater.ElectronUpdaterDownloadUpdateError({
          channel: "latest",
          cause: new Error("download refused"),
        }),
      ),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-available", {
          version: "1.2.4",
          releaseNotes: "## What's changed\n- fix: queued update",
        });
        yield* flushCallbacks;

        online = false;
        yield* TestClock.adjust("15 seconds");
        assert.equal(harness.checkCount(), 1);
        const state = yield* updates.getState;
        assert.equal(state.status, "available");
        assert.equal(state.availableVersion, "1.2.4");
        // The failed poll never surfaces; any message is the refused auto-download's.
        assert.notInclude(state.message ?? "", "ERR_INTERNET_DISCONNECTED");
        assert.lengthOf(state.releaseNotes, 1);

        online = true;
        yield* TestClock.adjust("2 minutes");
        assert.equal(harness.checkCount(), 2);
        // Personal fork: the offer's own auto-download. A failed version's
        // background retry waits a day, so the retried poll doesn't download again.
        assert.equal(harness.downloadCount(), 1);
        yield* TestClock.adjust("2 minutes");
        assert.equal(harness.checkCount(), 2);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect.each([
    // Personal fork: the newly found 1.2.5 auto-downloads first, so the manual one is refused.
    { action: "download", offer: "update-available", found: "1.2.5", accepted: false },
    { action: "install", offer: "update-downloaded", found: "1.2.5", accepted: false },
  ] as const)(
    "a $action waiting out a refresh check acts on what it found ($found)",
    ({ action, offer, found, accepted }) =>
      Effect.gen(function* () {
        const checkStarted = yield* Deferred.make<void>();
        const releaseCheck = yield* Deferred.make<void>();
        let downloads = 0;
        let installs = 0;
        const harness = makeHarness({
          checkForUpdates: Deferred.succeed(checkStarted, undefined).pipe(
            Effect.andThen(Deferred.await(releaseCheck)),
            // electron-updater emits the check's outcome before its promise resolves.
            Effect.andThen(
              Effect.sync(() => {
                if (found !== null) harness.emit("update-available", { version: found });
              }),
            ),
          ),
          // Personal fork: offers auto-download / auto-install; fail those first attempts so
          // the manual action is the one that waits out the check.
          downloadUpdate: Effect.suspend(() =>
            ++downloads === 1
              ? Effect.fail(
                  new ElectronUpdater.ElectronUpdaterDownloadUpdateError({
                    channel: "latest",
                    cause: new Error("first attempt failed"),
                  }),
                )
              : Effect.void,
          ),
          quitAndInstall: Effect.suspend(() =>
            ++installs === 1
              ? Effect.fail(
                  new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
                    channel: "latest",
                    isSilent: true,
                    isForceRunAfter: true,
                    cause: new Error("first attempt failed"),
                  }),
                )
              : Effect.void,
          ),
        });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const updates = yield* DesktopUpdates.DesktopUpdates;
            yield* updates.configure;
            harness.emit(offer, { version: "1.2.4" });
            yield* flushCallbacks;
            // The failed auto-action left the offer in place for the manual one.
            assert.equal(
              action === "download" ? harness.downloadCount() : harness.quitAndInstalls(),
              1,
            );

            const checkFiber = yield* updates.check("poll").pipe(Effect.forkScoped);
            yield* Deferred.await(checkStarted);
            const actionFiber = yield* updates[action].pipe(Effect.forkScoped);
            yield* flushCallbacks;

            yield* Deferred.succeed(releaseCheck, undefined);
            assert.isTrue((yield* Fiber.join(checkFiber)).checked);
            assert.equal((yield* Fiber.join(actionFiber)).accepted, accepted);
            const state = yield* updates.getState;
            assert.equal(state.availableVersion, found ?? "1.2.4");
            if (action === "download") assert.equal(state.status, "downloading");
          }),
        ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
      }),
  );

  it.effect("preserves a queued installer after a background updater error", () => {
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => harness.emit("update-not-available")),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        harness.emit("error", new Error("background updater failure"));
        yield* flushCallbacks;

        const state = yield* updates.getState;
        assert.equal(state.status, "downloaded");
        assert.equal(state.downloadedVersion, "1.2.4");
        assert.equal(state.errorContext, "install");

        const result = yield* updates.install;
        assert.isTrue(result.accepted);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("ignores background updater errors after automatic restart begins", () => {
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => harness.emit("update-not-available")),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        harness.emit("error", new Error("background updater failure"));
        yield* flushCallbacks;

        const state = yield* updates.getState;
        assert.equal(state.status, "downloaded");
        assert.equal(state.downloadedVersion, "1.2.4");
        assert.equal(state.errorContext, "install");

        const result = yield* updates.install;
        assert.isTrue(result.accepted);
        assert.isNull(result.state.message);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("logs the redacted cause of a rejected update check", () => {
    const cause = Object.assign(
      new Error("request failed for https://user:secret@example.com/update?token=secret"),
      { code: "ERR_UPDATER_LATEST_VERSION_NOT_FOUND" },
    );
    const updaterError = new ElectronUpdater.ElectronUpdaterCheckForUpdatesError({
      channel: null,
      cause,
    });
    const harness = makeHarness({ checkForUpdates: Effect.fail(updaterError) });
    const loggedAnnotations: Array<Record<string, unknown>> = [];
    const logger = Logger.make(({ fiber }) => {
      const annotations = fiber.getRef(References.CurrentLogAnnotations);
      if (annotations.errorTag === "ElectronUpdaterCheckForUpdatesError") {
        loggedAnnotations.push(annotations);
      }
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        yield* updates.check("manual");

        const state = yield* updates.getState;
        const loggedAnnotation = loggedAnnotations.at(-1);
        assert.isDefined(loggedAnnotation);
        assert.equal(loggedAnnotation.errorTag, "ElectronUpdaterCheckForUpdatesError");
        assert.isNull(loggedAnnotation.channel);
        assert.equal(
          loggedAnnotation.cause,
          "Error [ERR_UPDATER_LATEST_VERSION_NOT_FOUND]: request failed for [redacted URL]",
        );
        assert.notProperty(loggedAnnotation, "error");
        assert.notInclude(Object.values(loggedAnnotation).map(String).join(" "), "secret");
        assert.equal(
          state.message,
          "Electron updater failed to check for updates on channel default.",
        );
        assert.notInclude(state.message ?? "", "secret");
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestClock.layer(),
          harness.layer,
          Logger.layer([logger], { mergeWithExisting: false }),
        ),
      ),
    );
  });

  it.effect("downloads the newest release published since the last check", () => {
    // electron-updater downloads the release its last checkForUpdates found.
    let published = "1.2.4";
    let lastChecked: string | undefined;
    let downloads = 0;
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => {
        lastChecked = published;
        harness.emit("update-available", { version: published });
      }),
      // Personal fork: fail the auto-download so the manual download is the one under test.
      downloadUpdate: Effect.suspend(() => {
        if (++downloads === 1) {
          return Effect.fail(
            new ElectronUpdater.ElectronUpdaterDownloadUpdateError({
              channel: "latest",
              cause: new Error("first attempt failed"),
            }),
          );
        }
        harness.emit("update-downloaded", { version: lastChecked });
        return Effect.void;
      }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("poll");
        yield* flushCallbacks;
        assert.equal((yield* updates.getState).availableVersion, "1.2.4");

        published = "1.2.5";
        const checks = harness.checkCount();
        const result = yield* updates.download;
        yield* flushCallbacks;
        assert.isTrue(result.completed);
        assert.equal((yield* updates.getState).downloadedVersion, "1.2.5");
        // Personal fork: update-downloaded installs at once, with no feed check beyond the
        // download's own.
        assert.equal(harness.quitAndInstalls(), 1);
        assert.equal(harness.checkCount(), checks + 1);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("installs the retained download when a stale feed offers an older release", () => {
    let published: string | null = "1.2.5";
    let installedVersion: string | null | undefined;
    let installs = 0;
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: published })),
      downloadUpdate: Effect.sync(() => harness.emit("update-downloaded", { version: "1.2.5" })),
      // Personal fork: fail the auto-install so the 1.2.5 download stays retained.
      quitAndInstall: Effect.suspend(() => {
        if (++installs === 1) {
          return Effect.fail(
            new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
              channel: "latest",
              isSilent: true,
              isForceRunAfter: true,
              cause: new Error("first attempt failed"),
            }),
          );
        }
        installedVersion = harness.sentStates.at(-1)?.downloadedVersion;
        return Effect.void;
      }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("poll");
        yield* updates.download;
        yield* flushCallbacks;

        published = "1.2.4";
        yield* TestClock.adjust("2 minutes");
        const checks = harness.checkCount();
        const result = yield* updates.installPrepared("1.2.5");
        assert.isTrue(result.accepted);
        assert.equal(harness.downloadCount(), 1);
        assert.equal(harness.checkCount(), checks);
        // Personal fork: the first, automatic install attempt failed.
        assert.equal(harness.quitAndInstalls(), 2);
        assert.equal(installedVersion, "1.2.5");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("requires fresh confirmation when cache recovery downloads another release", () => {
    let installs = 0;
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: "1.2.5" })),
      downloadUpdate: Effect.sync(() => harness.emit("update-downloaded", { version: "1.2.5" })),
      // Personal fork: fail every auto-install so only the prepared installs are under test.
      quitAndInstall: Effect.suspend(() =>
        ++installs === 3
          ? Effect.void
          : Effect.fail(
              new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
                channel: "latest",
                isSilent: true,
                isForceRunAfter: true,
                cause: new Error("auto-install failed"),
              }),
            ),
      ),
    });
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* nextPublishedState(() =>
          harness.emit("update-downloaded", { version: "1.2.4", downloadedFile: "/cache/update" }),
        );
        yield* flushCallbacks;
        harness.deletedFiles.add("/cache/update");
        const result = yield* updates.installPrepared("1.2.4");
        yield* flushCallbacks;
        assert.equal(result.state.downloadedVersion, "1.2.5");
        assert.isFalse(result.accepted);
        // Only the two failed auto-installs (1.2.4, then the recovered 1.2.5) ran.
        assert.equal(harness.quitAndInstalls(), 2);
        assert.isTrue((yield* updates.installPrepared("1.2.5")).accepted);
        assert.equal(harness.quitAndInstalls(), 3);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("restores download state and permits retry after interruption", () =>
    Effect.gen(function* () {
      const actionStarted = yield* Deferred.make<void>();
      let disableDifferentialCalls = 0;
      const harness = makeHarness({
        setDisableDifferentialDownload: Effect.suspend(() => {
          disableDifferentialCalls += 1;
          if (disableDifferentialCalls === 1) {
            // configure
            return Effect.void;
          }
          if (disableDifferentialCalls === 2) {
            // auto-download from update-available: fail so status stays available
            return Effect.die(new Error("auto-download setup failed"));
          }
          if (disableDifferentialCalls === 3) {
            // first manual download: hang so we can interrupt
            return Deferred.succeed(actionStarted, undefined).pipe(Effect.andThen(Effect.never));
          }
          // retry after interrupt
          return Effect.void;
        }),
      });

      yield* Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          harness.emit("update-available", { version: "1.2.4" });
          yield* flushCallbacks;

          const afterAutoDownload = yield* updates.getState;
          assert.equal(afterAutoDownload.status, "available");

          const downloadFiber = yield* updates.download.pipe(Effect.forkScoped);
          yield* Deferred.await(actionStarted);
          yield* Fiber.interrupt(downloadFiber);

          const interruptedState = yield* updates.getState;
          assert.equal(interruptedState.status, "available");
          assert.equal(interruptedState.errorContext, "download");
          assert.equal(
            interruptedState.message,
            "Desktop update download action failed unexpectedly.",
          );

          harness.emit("download-progress", { percent: 45 });
          yield* flushCallbacks;
          assert.deepEqual(yield* updates.getState, interruptedState);

          const retry = yield* updates.download;
          assert.isTrue(retry.accepted);
          assert.isTrue(retry.completed);
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    }),
  );

  it.effect("auto-installs and relaunches after update-downloaded", () => {
    let stopCalls = 0;
    const harness = makeHarness({
      stopBackend: Effect.sync(() => {
        stopCalls += 1;
      }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const desktopState = yield* DesktopState.DesktopState;
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        const state = yield* updates.getState;
        assert.equal(state.status, "downloaded");
        assert.equal(state.downloadedVersion, "1.2.4");
        assert.equal(stopCalls, 1);
        // Successful quitAndInstall leaves quitting=true (app is exiting).
        assert.isTrue(yield* Ref.get(desktopState.quitting));
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("marks the backend stop for an install as an update restart", () => {
    let markersAtStop: ReadonlyArray<string> = [];
    let inProgressAtStop: string | undefined;
    const harness = makeHarness({
      stopBackend: Effect.sync(() => {
        markersAtStop = [...harness.updateRestartMarkers];
        inProgressAtStop = harness.updateInProgressMarker();
      }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        yield* TestClock.setTime(1_000);
        const environment = yield* DesktopEnvironment.DesktopEnvironment;
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        assert.equal(harness.quitAndInstalls(), 1);
        assert.deepEqual(markersAtStop, [
          environment.path.join(environment.baseDir, "runtime", DESKTOP_UPDATE_RESTART_MARKER_FILE),
        ]);
        // SSH launchers wait on this until the replacement backend publishes its runtime.
        assert.deepEqual(JSON.parse(inProgressAtStop ?? "null"), {
          startedAt: 1_000,
          expiresAt: 61_000,
        });
        assert.isDefined(harness.updateInProgressMarker());
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("flags an install that did not apply and keeps the flag through checks", () => {
    const harness = makeHarness({
      installRecord: JSON.stringify({ fromVersion: "1.2.3", targetVersion: "1.2.4" }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.equal((yield* updates.getState).notAppliedVersion, "1.2.4");
        assert.isDefined(harness.previousInstallRecord());

        harness.emit("update-available", { version: "1.2.4" });
        yield* flushCallbacks;
        const state = yield* updates.getState;
        // Personal fork: other offers auto-download, but never the release that did not apply.
        assert.equal(state.status, "available");
        assert.equal(state.notAppliedVersion, "1.2.4");
        yield* TestClock.adjust("15 seconds");
        assert.equal(harness.downloadCount(), 0);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  // regression: #52086 a launch while the Windows installer was still running flagged a failure
  it.effect("waits for a recent install to finish before flagging it as not applied", () => {
    const harness = makeHarness({
      checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: "1.2.4" })),
      installRecord: JSON.stringify({
        fromVersion: "1.2.3",
        targetVersion: "1.2.4",
        startedAt: 1_000,
      }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        yield* TestClock.setTime(31_000);
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.isUndefined((yield* updates.getState).notAppliedVersion);
        assert.isDefined(harness.previousInstallRecord());

        yield* TestClock.adjust("5 minutes");
        assert.equal((yield* updates.getState).notAppliedVersion, "1.2.4");
        assert.equal(harness.downloadCount(), 0);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  // regression: #19291 an install that did apply was still flagged as not applied
  it.effect("does not flag an install that applied", () => {
    const harness = makeHarness({
      installRecord: JSON.stringify({ fromVersion: "1.2.2", targetVersion: "1.2.3" }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.isUndefined((yield* updates.getState).notAppliedVersion);
        assert.isUndefined(harness.previousInstallRecord());
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect.each(["staged", "failed", "error event"] as const)(
    "overlaps native preparation with backend stop and waits before committing or recovering (%s)",
    (outcome) =>
      Effect.gen(function* () {
        const stopping = yield* Deferred.make<void>();
        const stopped = yield* Deferred.make<void>();
        const staged = yield* Deferred.make<void>();
        const committed = yield* Deferred.make<void>();
        const harness = makeHarness({
          stopBackend: Deferred.succeed(stopping, undefined).pipe(
            Effect.andThen(Deferred.await(stopped)),
          ),
          quitAndInstall: Deferred.succeed(committed, undefined).pipe(Effect.asVoid),
          prepareInstall: Effect.gen(function* () {
            yield* Deferred.await(stopping);
            const cause = new Error("Squirrel rejected the archive");
            if (outcome === "failed") harness.emit("error", cause);
            yield* Deferred.succeed(staged, undefined);
            if (outcome === "failed") {
              return yield* new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
                channel: "latest",
                isSilent: true,
                isForceRunAfter: true,
                cause,
              });
            }
          }),
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const updates = yield* DesktopUpdates.DesktopUpdates;
            yield* updates.configure;
            // Personal fork: update-downloaded starts the install itself, so drive that one
            // instead of queueing a second install behind it.
            const { changes } = yield* updates.subscribe;
            const recovered = yield* changes.pipe(
              Stream.filter((state) => state.errorContext === "install"),
              Stream.runHead,
              Effect.forkChild,
            );
            yield* nextPublishedState(() =>
              harness.emit("update-downloaded", { version: "1.2.4" }),
            );
            yield* Deferred.await(staged);
            if (outcome === "error event") harness.emit("error", new Error("Installer failed"));
            assert.notInclude(harness.installSteps, "startBackend");
            assert.equal(harness.quitAndInstalls(), 0);
            yield* Deferred.succeed(stopped, undefined);
            if (outcome !== "staged") {
              yield* Fiber.join(recovered);
              assert.deepEqual(harness.installSteps, ["closeSshTunnels", "startBackend"]);
              assert.equal((yield* updates.getState).errorContext, "install");
              assert.isUndefined(harness.updateInProgressMarker());
            } else {
              yield* Deferred.await(committed);
              assert.equal(harness.quitAndInstalls(), 1);
            }
          }),
        ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
      }),
  );

  // regression: #20103 Squirrel.Mac renamed the app on a channel switch and could not relaunch it
  it.effect("keeps the installed macOS app name when installing an update", () => {
    const harness = makeHarness();
    const statePath = `/tmp/t3-desktop-updates-home-${process.pid}/Library/Caches/com.t3tools.t3code.ShipIt/ShipItState.plist`;
    const staged = {
      targetBundleURL: "file:///Applications/T3%20Code%20(Nightly).app/",
      launchAfterInstallation: false,
    };
    harness.files.set(statePath, JSON.stringify({ ...staged, useUpdateBundleName: true }));

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;
        yield* updates.install;
        assert.equal(harness.quitAndInstalls(), 1);
        assert.deepEqual(JSON.parse(harness.files.get(statePath) ?? ""), {
          ...staged,
          useUpdateBundleName: false,
        });
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("keeps windows and restarts backends when quitAndInstall fails", () => {
    const harness = makeHarness({
      quitAndInstall: Effect.fail(
        new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
          channel: "latest",
          isSilent: true,
          isForceRunAfter: true,
          cause: new Error("installer refused"),
        }),
      ),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const desktopState = yield* DesktopState.DesktopState;
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        // Personal fork: auto-install already ran on update-downloaded, failed, and
        // recovered the backend without quitting.
        assert.isFalse(yield* Ref.get(desktopState.quitting));
        assert.deepEqual(harness.installSteps, [
          "closeSshTunnels",
          "quitAndInstall",
          "startBackend",
        ]);

        const result = yield* updates.install;
        assert.isTrue(result.accepted);
        assert.equal(
          result.state.message,
          "Electron updater failed to quit and install the update on channel latest (silent: true, force run after: true). Error: installer refused",
        );
        assert.isFalse(yield* Ref.get(desktopState.quitting));
        assert.deepEqual(harness.installSteps, [
          "closeSshTunnels",
          "quitAndInstall",
          "startBackend",
          "closeSshTunnels",
          "quitAndInstall",
          "startBackend",
        ]);
        assert.equal(harness.updateRestartMarkers.size, 0);
        assert.isUndefined(harness.updateInProgressMarker());
        assert.equal(harness.installRecords.size, 0);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("restores only desired-running instances after an installer error event", () => {
    const starts: string[] = [];
    const stops: string[] = [];
    const makeInstance = (id: DesktopBackendPool.BackendInstanceId, initiallyRunning: boolean) => {
      let desiredRunning = initiallyRunning;
      return {
        id,
        label: Effect.succeed(id),
        currentConfig: Effect.succeedNone,
        start: Effect.sync(() => {
          starts.push(id);
          desiredRunning = true;
        }),
        stop: () =>
          Effect.sync(() => {
            stops.push(id);
            desiredRunning = false;
          }),
        snapshot: Effect.sync(() => ({
          desiredRunning,
          ready: false,
          activePid: Option.none(),
          restartAttempt: 0,
          restartScheduled: false,
        })),
        waitForReady: () => Effect.succeed(true),
      } satisfies DesktopBackendPool.DesktopBackendInstance;
    };
    const primary = makeInstance(DesktopBackendPool.PRIMARY_INSTANCE_ID, false);
    const wsl = makeInstance(DesktopBackendPool.BackendInstanceId("wsl:default"), true);
    const harness = makeHarness({ backendInstances: [primary, wsl] });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit("update-downloaded", { version: "1.2.4" });
        yield* flushCallbacks;

        yield* updates.install;
        assert.sameMembers(stops, [primary.id, wsl.id]);
        assert.isFalse((yield* wsl.snapshot).desiredRunning);
        const { changes } = yield* updates.subscribe;
        const recovered = yield* Stream.runHead(changes).pipe(Effect.forkChild);
        yield* flushCallbacks;
        harness.emit("error", new Error("native installer refused"));
        const failed = Option.getOrThrow(yield* Fiber.join(recovered));
        assert.equal(failed.errorContext, "install");
        assert.equal(
          failed.message,
          "Desktop updater install operation reported an error. Error: native installer refused",
        );

        assert.deepEqual(starts, [wsl.id]);
        assert.isFalse((yield* primary.snapshot).desiredRunning);
        assert.isTrue((yield* wsl.snapshot).desiredRunning);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("persists channel changes through the settings service", () => {
    const harness = makeHarness({ beforeSetUpdateChannel: Effect.void });

    return Effect.scoped(
      Effect.gen(function* () {
        const settings = yield* DesktopAppSettings.DesktopAppSettings;
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;

        const state = yield* updates.setChannel("nightly");
        const persistedSettings = yield* settings.get;

        assert.equal(state.channel, "nightly");
        assert.equal(persistedSettings.updateChannel, "nightly");
        assert.equal(persistedSettings.updateChannelConfiguredByUser, true);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("offers older releases only to checks that leave the running build's track", () => {
    const harness = makeHarness({ beforeSetUpdateChannel: Effect.void });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        const before = harness.checkAllowedDowngrade.length;
        yield* updates.setChannel("nightly");
        yield* updates.setChannel("latest");
        yield* updates.check("remote-update", { allowDowngrade: true });

        // Back on its own Stable track the build never needs an older release.
        assert.deepEqual(harness.checkAllowedDowngrade.slice(before), [true, false, true]);
        assert.isFalse(harness.allowDowngrade());
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("offers nothing below a track switch's checked release", () => {
    const harness = makeHarness({
      appVersion: "1.2.4-nightly.20261027.1",
      beforeSetUpdateChannel: Effect.void,
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.setChannel("latest", { minimumVersion: "1.2.3" });

        harness.emit("update-available", { version: "1.2.2" });
        yield* flushCallbacks;
        assert.isNull((yield* updates.getState).availableVersion);
        harness.emit("update-downloaded", { version: "1.2.2" });
        yield* flushCallbacks;
        assert.isNull((yield* updates.getState).downloadedVersion);

        harness.emit("update-available", { version: "1.2.3" });
        yield* flushCallbacks;
        assert.equal((yield* updates.getState).availableVersion, "1.2.3");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("keeps a track switch's older release offered through later polls", () => {
    const harness = makeHarness({
      appVersion: "1.2.4-nightly.20261027.1",
      alwaysOn: false,
      beforeSetUpdateChannel: Effect.void,
      // The updater offers an older release only while downgrades are allowed.
      checkForUpdates: Effect.sync(() => {
        if (harness.allowDowngrade()) harness.emit("update-available", { version: "1.2.3" });
        else harness.emit("update-not-available");
      }),
      // Personal fork: an offer auto-downloads, and polls skip while downloading. Fail that
      // download so the offer stays available for the polls under test.
      downloadUpdate: Effect.fail(
        new ElectronUpdater.ElectronUpdaterDownloadUpdateError({
          channel: "latest",
          cause: new Error("download refused"),
        }),
      ),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* TestClock.adjust("15 seconds");
        yield* updates.setChannel("latest", { minimumVersion: "1.2.3" });
        yield* flushCallbacks;
        assert.equal((yield* updates.getState).availableVersion, "1.2.3");

        const checks = harness.checkCount();
        yield* TestClock.adjust("1 hour");
        assert.equal(harness.checkCount(), checks + 1);
        const state = yield* updates.getState;
        assert.equal(state.status, "available");
        assert.equal(state.availableVersion, "1.2.3");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("keeps a saved Nightly track across a restart without crossing on its own", () => {
    // A Stable build whose switch to Nightly was refused before the app quit; its floor is gone.
    const harness = makeHarness({ savedChannel: "nightly" });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("startup");
        const state = yield* nextPublishedState(() =>
          harness.emit("update-available", { version: "1.2.4-nightly.20261027.1" }),
        );
        assert.equal(state.channel, "nightly");
        assert.isNull(state.availableVersion);
        assert.equal(state.status, "error");
        assert.equal(state.errorContext, "check");
        assert.isTrue(state.canRetry);
        assert.deepEqual(state.trackMismatch, { buildChannel: "latest" });
        assert.deepEqual(harness.checkAllowedDowngrade, [false]);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });
});

describe("describeUpdateErrorCause", () => {
  it("removes URLs, credentials, response bodies, and headers from summaries", () => {
    const messages = [
      "Cannot download https://user:url-secret@example.com/update?token=query-secret, status 403",
      "Request failed: Bearer bearer-secret",
      "Request failed: Basic basic-secret",
      "Request failed: Authorization: Bearer header-secret",
      "Request failed: Cookie=session-secret",
      "Request failed: api_key=\"key-secret\" password='password-secret' access_token=token-secret",
      '404 Not Found\n{"body":"body-secret"}\nHeaders: cookie=header-secret',
      "Request failed\rHeaders: cookie=header-secret",
    ];

    for (const message of messages) {
      const summary = DesktopUpdates.describeUpdateErrorCause(new Error(message));
      assert.include(summary, "Error:");
      assert.notInclude(summary, "secret");
      assert.notInclude(summary, "https://");
      assert.notInclude(summary, "Headers:");
    }
    assert.equal(
      DesktopUpdates.describeUpdateErrorCause("404 Not Found\nbody-secret"),
      "404 Not Found",
    );
  });
});

describe("DesktopUpdates under a managed policy", () => {
  const message = "Example Corp manages T3 Code updates.";
  const managed = (
    policy: Partial<DesktopUpdatePolicy.UpdatePolicy>,
  ): DesktopUpdatePolicy.UpdatePolicy => ({
    ...DesktopUpdatePolicy.unmanagedUpdatePolicy,
    message,
    ...policy,
  });

  it.effect("never checks when updates are off", () => {
    const harness = makeHarness({ policy: managed({ mode: "off" }) });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* TestClock.adjust("10 minutes");

        const state = yield* updates.getState;
        assert.equal(state.status, "disabled");
        assert.equal(state.message, message);
        assert.isFalse((yield* updates.check("menu")).checked);
        assert.deepEqual(yield* updates.disabledReason, Option.some(message));
        assert.equal(harness.checkCount(), 0);
        assert.equal(harness.listenerCount(), 0);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("updates from the administrator's feed", () => {
    const harness = makeHarness({
      // Any user can set the mock flag; it must not redirect a managed feed.
      env: { T3CODE_DESKTOP_MOCK_UPDATES: "true" },
      policy: managed({ feedUrl: "https://updates.example.com/t3code" }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.equal((yield* updates.getState).status, "idle");
        assert.deepEqual(harness.feedUrls(), [
          { provider: "generic", url: "https://updates.example.com/t3code" },
        ]);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("refuses the nightly channel without nightly", () => {
    const harness = makeHarness({ policy: managed({ allowNightly: false }) });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        const error = yield* updates.setChannel("nightly").pipe(Effect.flip);
        assert.equal(error._tag, "DesktopUpdateChannelManagedError");
        assert.equal((yield* updates.getState).channel, "latest");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("holds a nightly install until its user switches to stable", () => {
    const harness = makeHarness({
      appVersion: "1.2.3-nightly.20261028.1",
      // A managed app ignores the mock feed, so give it a real one.
      policy: managed({ allowNightly: false, feedUrl: "https://updates.example.com/t3code" }),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* TestClock.adjust("10 minutes");

        const held = yield* updates.getState;
        assert.equal(held.channel, "nightly");
        assert.equal(held.status, "disabled");
        assert.include(held.message ?? "", message);
        assert.isTrue(held.channelBlockedByPolicy);
        assert.isTrue((yield* encodeUpdateState(held)).channelBlockedByPolicy);
        assert.isFalse((yield* updates.check("menu")).checked);
        assert.equal(harness.checkCount(), 0);

        const stable = yield* updates.setChannel("latest");
        assert.equal(stable.channel, "latest");
        assert.isTrue(stable.enabled);
        assert.isUndefined(stable.channelBlockedByPolicy);
        assert.equal(harness.checkCount(), 1);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });
});
