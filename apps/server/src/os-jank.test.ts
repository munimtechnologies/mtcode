import * as NodeNet from "node:net";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  CommandAvailability,
  PosixProbeTimeoutError,
  WindowsShellEnvironment,
} from "@t3tools/shared/shell";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeOS from "node:os";

import {
  fixPath,
  hydratePosixEnvironment,
  PosixAccountShell,
  PosixShellProbe,
  refreshWindowsPath,
} from "./os-jank.ts";

it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "keeps the event loop free while the login shell runs",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      const node = yield* HostProcess.ExecutablePath;
      const server = yield* Effect.acquireRelease(
        Effect.sync(() => NodeNet.createServer((socket) => socket.end("answer"))),
        (server) => Effect.sync(() => server.close()),
      );
      yield* Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => resume(Effect.void));
      });
      const { port } = server.address() as NodeNet.AddressInfo;
      const shell = `${directory}/login-shell`;
      // The shell finishes only after this process answers it, which a blocking probe prevents.
      yield* fileSystem.writeFileString(
        shell,
        `#!/bin/sh
"${node}" -e 'require("node:net").connect(${port}, "127.0.0.1").resume()' || exit 1
PATH="/opt/tools/bin:$PATH"
export PATH
eval "$2"
`,
        { mode: 0o755 },
      );
      const env: NodeJS.ProcessEnv = { HOME: "/home/user", SHELL: shell, PATH: "/usr/bin" };

      yield* fixPath().pipe(Effect.provideService(HostProcess.Environment, env));

      assert.equal(env.PATH?.split(":")[0], "/opt/tools/bin");
    }).pipe(Effect.provide(NodeServices.layer)),
);

// MT Code reads the whole login-shell environment (`env -0` between markers).
const fullEnvironmentProbe = (path: string) =>
  `__T3CODE_ENV_ALL_START__\nPATH=${path}\0__T3CODE_ENV_ALL_END__\n`;

const hydrateFrom = (env: NodeJS.ProcessEnv, shell: Record<string, string>) =>
  hydratePosixEnvironment(env, "linux").pipe(
    Effect.provideService(PosixShellProbe, () =>
      Effect.succeed(
        `__T3CODE_ENV_ALL_START__\n${Object.entries(shell)
          .map(([name, value]) => `${name}=${value}\0`)
          .join("")}__T3CODE_ENV_ALL_END__\n`,
      ),
    ),
  );

it.effect("imports the whole login-shell environment, not just PATH", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

    yield* hydrateFrom(env, {
      PATH: "/home/u/.nvm/bin:/usr/bin",
      EDITOR: "nvim",
      GOROOT: "/home/u/.gvm/go",
      RBENV_SHELL: "zsh",
    });

    assert.equal(env.EDITOR, "nvim");
    assert.equal(env.GOROOT, "/home/u/.gvm/go");
    assert.equal(env.RBENV_SHELL, "zsh");
    assert.equal(env.PATH, "/home/u/.nvm/bin:/usr/bin");
  }),
);

it.effect("keeps runtime-owned variables out of the import", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = {
      SHELL: "/bin/zsh",
      PATH: "/usr/bin",
      HOME: "/run/service-home",
      T3CODE_NO_BROWSER: "1",
    };

    yield* hydrateFrom(env, {
      HOME: "/home/u",
      T3CODE_NO_BROWSER: "0",
      PWD: "/home/u",
      SHLVL: "3",
      EDITOR: "nvim",
    });

    assert.equal(env.HOME, "/run/service-home");
    assert.equal(env.T3CODE_NO_BROWSER, "1");
    assert.equal(env.PWD, undefined);
    assert.equal(env.SHLVL, undefined);
    assert.equal(env.EDITOR, "nvim");
  }),
);

it.effect("preserves inherited values instead of overwriting them from the login shell", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = {
      SHELL: "/bin/zsh",
      PATH: "/usr/bin",
      SSH_AUTH_SOCK: "/tmp/inherited.sock",
      EDITOR: "vi",
    };

    yield* hydrateFrom(env, {
      SSH_AUTH_SOCK: "/tmp/login-shell.sock",
      EDITOR: "nvim",
    });

    assert.equal(env.SSH_AUTH_SOCK, "/tmp/inherited.sock");
    assert.equal(env.EDITOR, "vi");
  }),
);

it.effect("backfills a session handle the service was launched without", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

    yield* hydrateFrom(env, { SSH_AUTH_SOCK: "/tmp/login-shell.sock" });

    assert.equal(env.SSH_AUTH_SOCK, "/tmp/login-shell.sock");
  }),
);

it.effect("treats an inherited empty value as absent", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin", EDITOR: "" };

    yield* hydrateFrom(env, { EDITOR: "nvim" });

    assert.equal(env.EDITOR, "nvim");
  }),
);

it.effect("keeps the inherited environment when every candidate shell fails", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin", EDITOR: "vi" };

    yield* hydratePosixEnvironment(env, "linux").pipe(
      Effect.provideService(PosixShellProbe, (file) =>
        Effect.fail(new PosixProbeTimeoutError({ file })),
      ),
    );

    assert.equal(env.EDITOR, "vi");
    // Existing CLI dirs may follow, so only the inherited entry's position is fixed.
    assert.equal(env.PATH?.split(":")[0], "/usr/bin");
  }),
);

it.effect.each(["darwin", "linux"] as const)(
  "keeps the prepared PATH and still hydrates HOME on %s",
  (platform) =>
    Effect.gen(function* () {
      let calls = 0;
      const env: NodeJS.ProcessEnv = { PATH: "/prepared/bin:/usr/bin" };

      yield* fixPath({ shellEnvironmentPrepared: true }).pipe(
        Effect.provideService(HostProcess.Platform, platform),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(PosixShellProbe, () => {
          calls += 1;
          throw new Error("The prepared environment must not launch another shell");
        }),
        Effect.provide(NodeServices.layer),
      );

      assert.equal(calls, 0);
      assert.equal(env.PATH, "/prepared/bin:/usr/bin");
      assert.equal(env.HOME, NodeOS.userInfo().homedir);
    }),
);

it.effect("hydrates PATH when the desktop handoff is absent", () =>
  Effect.gen(function* () {
    let calls = 0;
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixShellProbe, () => {
        calls += 1;
        return Effect.succeed(fullEnvironmentProbe("/opt/tools/bin"));
      }),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(calls, 1);
    assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
  }),
);

// The inherited PATH already holds the absolute fallback dirs, so each case only
// depends on whether the fixture HOME has ~/.local/bin, not on this host.
it.effect("falls back to existing CLI dirs when probes return no PATH", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const cases = [
      {
        localBin: true,
        inherited: (home: string) =>
          `${home}/.nvm/bin:/usr/local/bin:/usr/bin:/opt/homebrew/bin:/usr/bin`,
        probe: "",
        expected: (home: string) =>
          `${home}/.nvm/bin:/usr/local/bin:/usr/bin:/opt/homebrew/bin:${home}/.local/bin`,
      },
      {
        localBin: false,
        inherited: () => "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
        probe: "",
        expected: () => "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
      },
      {
        localBin: true,
        inherited: () => "/usr/bin",
        probe: fullEnvironmentProbe("/opt/tools/bin"),
        expected: () => "/opt/tools/bin:/usr/bin",
      },
    ];

    for (const testCase of cases) {
      const home = yield* fileSystem.makeTempDirectoryScoped();
      if (testCase.localBin) {
        yield* fileSystem.makeDirectory(`${home}/.local/bin`, { recursive: true });
      }
      const env: NodeJS.ProcessEnv = {
        HOME: home,
        SHELL: "/bin/zsh",
        PATH: testCase.inherited(home),
      };

      yield* fixPath().pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(PosixShellProbe, () => Effect.succeed(testCase.probe)),
      );

      assert.equal(env.PATH, testCase.expected(home));
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("waits longer for a login shell that times out at startup", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixShellProbe, (file, _args, timeout) =>
        // This profile takes 8 seconds while the machine is under load.
        Duration.toSeconds(timeout) < 8
          ? Effect.fail(new PosixProbeTimeoutError({ file }))
          : Effect.succeed(fullEnvironmentProbe("/opt/tools/bin")),
      ),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(env.PATH, "/opt/tools/bin:/usr/bin");
  }),
);

// WSL launches the server without SHELL; terminals must still open the account's shell.
it.effect("fills a missing SHELL from the account shell but keeps an explicit one", () =>
  Effect.gen(function* () {
    const missing: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    const explicit: NodeJS.ProcessEnv = { SHELL: "/bin/bash", PATH: "/usr/bin" };
    const probedShells: string[] = [];

    for (const env of [missing, explicit]) {
      yield* fixPath().pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Environment, env),
        Effect.provideService(PosixAccountShell, () => "/bin/zsh"),
        Effect.provideService(PosixShellProbe, (file) => {
          probedShells.push(file);
          return Effect.succeed(fullEnvironmentProbe("/opt/tools/bin"));
        }),
        Effect.provide(NodeServices.layer),
      );
    }

    assert.equal(missing.SHELL, "/bin/zsh");
    assert.equal(explicit.SHELL, "/bin/bash");
    assert.deepEqual(probedShells, ["/bin/zsh", "/bin/bash"]);
  }),
);

it.effect("leaves SHELL unset when the account shell is a disabled login", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    yield* fixPath({ shellEnvironmentPrepared: true }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(PosixAccountShell, () => "/usr/sbin/nologin"),
      Effect.provide(NodeServices.layer),
    );

    assert.equal(env.SHELL, undefined);
  }),
);

it.effect("replaces a Path-spelled Windows PATH instead of adding a second key", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { Path: "C:\\Windows" };

    yield* fixPath().pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(WindowsShellEnvironment, () => Effect.succeed({ PATH: "C:\\Tools" })),
      Effect.provideService(CommandAvailability, () => Effect.succeed(true)),
      Effect.provide(NodeServices.layer),
    );

    assert.deepEqual(env, { PATH: "C:\\Tools;C:\\Windows" });
  }),
);

it.effect("adds a directory an installer wrote to the registry after launch", () =>
  Effect.gen(function* () {
    const env: NodeJS.ProcessEnv = { Path: "C:\\Tools;C:\\Windows" };
    const installed = "C:\\Users\\me\\AppData\\Local\\cursor-agent";

    yield* refreshWindowsPath().pipe(
      Effect.provideService(HostProcess.Platform, "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(WindowsShellEnvironment, () =>
        Effect.succeed({ PATH: `C:\\Windows;${installed}` }),
      ),
    );

    assert.deepEqual(env, { PATH: `C:\\Tools;C:\\Windows;${installed}` });
  }),
);
