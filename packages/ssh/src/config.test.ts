import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { discoverSshHosts, parseKnownHosts } from "./config.ts";

function makeTempHomeDir() {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.makeTempDirectoryScoped({ prefix: "t3-ssh-test-" });
  });
}

describe("ssh config", () => {
  it.effect("discovers ssh config hosts across included files", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const homeDir = yield* makeTempHomeDir();
      const sshDir = path.join(homeDir, ".ssh");
      yield* fs.makeDirectory(path.join(sshDir, "config.d"), { recursive: true });
      yield* fs.makeDirectory(path.join(sshDir, "teams", "one"), { recursive: true });
      const blockedDir = path.join(sshDir, "teams", "blocked");
      yield* fs.makeDirectory(blockedDir);
      yield* fs.chmod(blockedDir, 0o000);
      yield* Effect.addFinalizer(() => fs.chmod(blockedDir, 0o755).pipe(Effect.ignore));
      yield* fs.writeFileString(
        path.join(sshDir, "config"),
        [
          "Host devbox devbox-admin",
          "  HostName 'devbox.example.com'",
          "Host=equalsbox",
          "Host *",
          "Include=config.d/*.conf",
          "Include teams/*/*.conf",
          "",
        ].join("\n"),
      );
      yield* fs.writeFileString(
        path.join(sshDir, "teams", "one", "hosts.conf"),
        "Host fixture\n  HostName fixture.example.com\n",
      );
      yield* fs.writeFileString(
        path.join(sshDir, "config.d", "team.conf"),
        [
          "Host staging",
          "  HostName staging.example.com",
          "Host *",
          "  ServerAliveInterval 30",
          "",
        ].join("\n"),
      );
      yield* fs.writeFileString(
        path.join(sshDir, "known_hosts"),
        [
          "devbox.example.com ssh-ed25519 AAAA",
          "staging.example.com ssh-ed25519 AAAA",
          "known.example.com ssh-ed25519 AAAA",
          "|1|hashed|entry ssh-ed25519 AAAA",
          "[bastion.example.com]:2222 ssh-ed25519 AAAA",
          "",
        ].join("\n"),
      );

      const hosts = yield* discoverSshHosts({ homeDir });
      assert.deepEqual(hosts, [
        {
          alias: "bastion.example.com",
          hostname: "bastion.example.com",
          username: null,
          port: 2222,
          source: "known-hosts",
        },
        {
          alias: "devbox",
          hostname: "devbox.example.com",
          username: null,
          port: null,
          source: "ssh-config",
        },
        {
          alias: "devbox-admin",
          hostname: "devbox.example.com",
          username: null,
          port: null,
          source: "ssh-config",
        },
        {
          alias: "equalsbox",
          hostname: "equalsbox",
          username: null,
          port: null,
          source: "ssh-config",
        },
        {
          alias: "fixture",
          hostname: "fixture.example.com",
          username: null,
          port: null,
          source: "ssh-config",
        },
        {
          alias: "known.example.com",
          hostname: "known.example.com",
          username: null,
          port: null,
          source: "known-hosts",
        },
        {
          alias: "staging",
          hostname: "staging.example.com",
          username: null,
          port: null,
          source: "ssh-config",
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("discovers hosts through quoted and escaped Include paths", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const homeDir = yield* makeTempHomeDir();
      const sshDir = path.join(homeDir, ".ssh");
      yield* fs.makeDirectory(sshDir);
      const files = ["team space.conf", "team#hash.conf", "team=equals.conf", "escaped space.conf"];
      for (const [index, file] of files.entries()) {
        yield* fs.writeFileString(path.join(sshDir, file), `Host target-${index}\n`);
      }
      yield* fs.writeFileString(
        path.join(sshDir, "config"),
        [
          "Include=\"team space.conf\" 'team#hash.conf' team=equals.conf escaped\\ space.conf # ignored.conf",
          'Host "quoted-host" # ignored-host',
          'Include "unterminated.conf',
        ].join("\n"),
      );
      const hosts = yield* discoverSshHosts({ homeDir });
      assert.deepEqual(
        hosts.map((host) => host.alias),
        ["quoted-host", "target-0", "target-1", "target-2", "target-3"],
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect("retains raw targets when included hostnames are inactive or uncertain", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const homeDir = yield* makeTempHomeDir();
      const sshDir = path.join(homeDir, ".ssh");
      yield* fs.makeDirectory(sshDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(sshDir, "config"),
        [
          "Host WORK*",
          "  HostName case-sensitive.example.com",
          "Host work",
          "Host dev",
          "  Include conditional.conf",
          "Host prod",
          "Host matched",
          "Match originalhost matched",
          "  Include match.conf",
          "Host matched",
          "  HostName fallback.example.com",
          "Host bracketed",
          "  Include bracket-[ab].conf",
          "  HostName bracket-fallback.example.com",
          "",
        ].join("\n"),
      );
      yield* fs.writeFileString(
        path.join(sshDir, "conditional.conf"),
        "Host prod\n  HostName blocked.example.com\n",
      );
      yield* fs.writeFileString(
        path.join(sshDir, "match.conf"),
        "Host matched\n  HostName match.example.com\n",
      );
      yield* fs.writeFileString(
        path.join(sshDir, "bracket-a.conf"),
        "HostName bracket-real.example.com\n",
      );
      yield* fs.writeFileString(
        path.join(sshDir, "known_hosts"),
        [
          "bracket-real.example.com ssh-ed25519 AAAA",
          "bracket-fallback.example.com ssh-ed25519 AAAA",
          "blocked.example.com ssh-ed25519 AAAA",
          "case-sensitive.example.com ssh-ed25519 AAAA",
          "match.example.com ssh-ed25519 AAAA",
          "fallback.example.com ssh-ed25519 AAAA",
          "",
        ].join("\n"),
      );

      const hosts = yield* discoverSshHosts({ homeDir });
      assert.deepEqual(
        hosts.filter((host) => host.source === "known-hosts").map((host) => host.hostname),
        [
          "blocked.example.com",
          "bracket-fallback.example.com",
          "bracket-real.example.com",
          "case-sensitive.example.com",
          "fallback.example.com",
          "match.example.com",
        ],
      );
      assert.equal(hosts.find((host) => host.alias === "bracketed")?.hostname, "bracketed");
      assert.equal(hosts.find((host) => host.alias === "prod")?.hostname, "prod");
      assert.equal(hosts.find((host) => host.alias === "work")?.hostname, "work");
      assert.equal(hosts.find((host) => host.alias === "matched")?.hostname, "matched");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps each explicit known_hosts port as its own destination", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const homeDir = yield* makeTempHomeDir();
      const sshDir = path.join(homeDir, ".ssh");
      yield* fs.makeDirectory(sshDir);
      yield* fs.writeFileString(
        path.join(sshDir, "known_hosts"),
        [
          "[100.64.0.1]:2222 ssh-ed25519 AAAA",
          "[100.64.0.1]:2223 ssh-ed25519 AAAA",
          "[fd7a:115c:a1e0::1]:2222 ssh-ed25519 AAAA",
          "",
        ].join("\n"),
      );

      const hosts = yield* discoverSshHosts({ homeDir });
      assert.deepEqual(
        hosts
          .map((host) => `${host.hostname} ${host.port}`)
          .toSorted((left, right) => left.localeCompare(right)),
        ["100.64.0.1 2222", "100.64.0.1 2223", "fd7a:115c:a1e0::1 2222"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps known_hosts ports that a configured alias for the address does not use", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const homeDir = yield* makeTempHomeDir();
      const sshDir = path.join(homeDir, ".ssh");
      yield* fs.makeDirectory(sshDir);
      yield* fs.writeFileString(
        path.join(sshDir, "known_hosts"),
        [
          "[192.0.2.10]:2222 ssh-ed25519 AAAA",
          "[192.0.2.10]:2223 ssh-ed25519 AAAA",
          "[192.0.2.20]:2222 ssh-ed25519 AAAA",
          "[box]:2200 ssh-ed25519 AAAA",
          "box ssh-ed25519 AAAA",
          "192.0.2.20 ssh-ed25519 AAAA",
          "",
        ].join("\n"),
      );
      yield* fs.writeFileString(
        path.join(sshDir, "config"),
        [
          "Host fixture",
          "  HostName 192.0.2.10",
          "  Port 22",
          "Host prod",
          "  HostName 192.0.2.20",
          "  Port 2222",
          "Host box",
          "  Port 2200",
          "",
        ].join("\n"),
      );

      const hosts = yield* discoverSshHosts({ homeDir });
      assert.deepEqual(
        hosts.map((host) => `${host.alias} ${host.port}`),
        ["192.0.2.10 2222", "192.0.2.10 2223", "box null", "fixture null", "prod null"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("skips unreadable directories when expanding Include globs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const homeDir = yield* makeTempHomeDir();
      const sshDir = path.join(homeDir, ".ssh");
      const restrictedDir = path.join(sshDir, "restricted.d");
      const lockedDir = path.join(sshDir, "locked");
      yield* fs.makeDirectory(restrictedDir, { recursive: true });
      yield* fs.makeDirectory(path.join(lockedDir, "sub"), { recursive: true });
      yield* fs.chmod(restrictedDir, 0o000);
      yield* fs.chmod(lockedDir, 0o000);
      yield* Effect.addFinalizer(() => fs.chmod(restrictedDir, 0o700).pipe(Effect.ignore));
      yield* Effect.addFinalizer(() => fs.chmod(lockedDir, 0o700).pipe(Effect.ignore));
      yield* fs.writeFileString(
        path.join(sshDir, "config"),
        "Include restricted.d/*.conf\nInclude locked/sub/*.conf\nHost ok\n  HostName ok.example.com\n",
      );
      assert.deepEqual(yield* discoverSshHosts({ homeDir }), [
        {
          alias: "ok",
          hostname: "ok.example.com",
          username: null,
          port: null,
          source: "ssh-config",
        },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("parses known_hosts entries without hashed, revoked or unknown-marker hosts", () =>
    Effect.sync(() => {
      assert.deepEqual(
        parseKnownHosts(
          [
            "github.com ssh-ed25519 AAAA",
            "gitlab.com,gitlab-alias ssh-ed25519 BBBB",
            "|1|hashed|entry ssh-ed25519 CCCC",
            "@cert-authority *.example.com ssh-ed25519 DDDD",
            "[ssh.example.com]:2200 ssh-ed25519 EEEE",
            "port.example.com:22 ssh-ed25519 HHHH",
            "::1 ssh-ed25519 FFFF",
            "2001:db8::1 ssh-ed25519 GGGG",
            "@cert-authority ca.example.com ssh-ed25519 IIII",
            "@cert-authority @cert-authority double.example.com ssh-ed25519 JJJJ",
            "@revoked revoked.example.com ssh-ed25519 KKKK",
            "@bogus bogus.example.com ssh-ed25519 MMMM",
            "",
          ].join("\n"),
        ),
        [
          { hostname: "::1", port: null },
          { hostname: "2001:db8::1", port: null },
          { hostname: "ca.example.com", port: null },
          { hostname: "github.com", port: null },
          { hostname: "gitlab-alias", port: null },
          { hostname: "gitlab.com", port: null },
          { hostname: "port.example.com", port: null },
          { hostname: "ssh.example.com", port: 2200 },
        ],
      );
    }),
  );
});
