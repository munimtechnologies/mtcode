import { describe, expect, it } from "vite-plus/test";

import {
  containsChangeRequestUrl,
  isSshRemoteUrl,
  userlessScpRemoteHost,
} from "./sourceControl.ts";

describe("containsChangeRequestUrl", () => {
  it.each([
    "Opened https://github.com/pingdotgg/t3code/pull/42",
    "Opened https://gitlab.example.com/group/project/-/merge_requests/42.",
    "Opened https://dev.azure.com/acme/project/_git/t3code/pullrequest/42",
    "Opened https://bitbucket.org/pingdotgg/t3code/pull-requests/42",
  ])("accepts supported change request URLs in agent text", (text) => {
    expect(containsChangeRequestUrl(text)).toBe(true);
  });

  it.each([
    "I will open a pull request next.",
    "https://github.com/pingdotgg/t3code/issues/42",
    "https://example.com/pull/not-a-number",
  ])("rejects text without a supported change request URL", (text) => {
    expect(containsChangeRequestUrl(text)).toBe(false);
  });
});

describe("isSshRemoteUrl", () => {
  it.each([
    "git@github.com:owner/repo.git",
    "alice+ci@github.com:owner/repo.git",
    "ssh://git@github.com/owner/repo.git",
    "github.com:owner/repo.git",
    "github-work:owner/repo.git",
    "gitserver:repo.git",
    "ssh.dev.azure.com:v3/Org/My Project/My Repo",
    "buildbox:/srv//git/repo.git",
    "buildbox:/srv/git/repo.git//",
  ])("reads %s as SSH", (remoteUrl) => {
    expect(isSshRemoteUrl(remoteUrl)).toBe(true);
  });

  it.each([
    "https://github.com/owner/repo.git",
    "C:/repos/repo",
    "/srv/git/repo.git",
    "./team:group/repo",
    "file:///srv/git/repo.git",
    "hg::owner/repo",
    "C:repo.git",
    "ssh.dev.azure.com :v3/Org/MyProject/MyRepo",
    "-oProxyCommand=x@github.com:owner/repo.git",
    "-oProxyCommand=x:owner/repo.git",
    "@github.com:owner/repo.git",
    ".\\dir@github.com:owner/repo",
  ])("does not read %s as SSH", (remoteUrl) => {
    expect(isSshRemoteUrl(remoteUrl)).toBe(false);
    expect(userlessScpRemoteHost(remoteUrl)).toBeNull();
  });
});
