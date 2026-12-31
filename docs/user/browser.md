# Built-in browser

Open **Browser** in the right panel or select a dev server in **Servers**. Use the toolbar to pick an element, annotate a region for your prompt or record a flow. Set viewport, recording options, default profile and link handling in **Settings → Browser**.

Web and mobile stream tabs from the [host](./remote-access.md#browser-host-setup). Streamed tabs can't use your device's passkeys. On desktop, [forward remote ports](./remote-access.md#browser-on-a-remote-environment) to use your own browser.

## Agent browser access

**Settings → Browser → Agent browser access** applies to the next agent session for the environment or project. Turning it off leaves explicit [Claude in Chrome](./providers-claude.md#claude-in-chrome) settings intact. Choose **Take control** before interacting with an agent's tab, then release it to resume.

## Import browser sessions

Close the source browser. In desktop **Settings → Browser → Browser profiles → Add profile**, choose **Import from** and approve any keyring prompt. This copies cookies once. Some sites require another sign-in. Check agent access before importing signed-in sessions.

- **macOS (Safari)**: Requires temporary **Full Disk Access** (grant in System Settings, quit/reopen T3 Code if macOS requires it, then reopen the import wizard). You can revoke Full Disk Access afterward.
- **Windows**: Supports Firefox, Zen, and Helium profiles using standard encryption. Other Chromium browsers use app-bound encryption and cannot be imported.
- Partitioned cookies are skipped on all platforms. Administrators can disable cookie import via [managed policy](./managed-policy.md#other-capabilities).

## Default browser on macOS

Select T3 Code in **System Settings → Desktop & Dock → Default web browser**. Switch back there too. Links open in the active browser panel or a new no-project thread.

## Separate task logins

For parallel tasks that need different logins, create a **Blank profile** for each task under **Settings → Browser → Browser profiles → Add profile**, then open **+ → Browser** in the panel tab bar and choose that profile.

Agents can read an open tab's `profileId` with `preview_status` and pass it to `preview_open` to create another tab in the same profile. The built-in IDs are `default` and `incognito`; custom profiles use their ID, not their display name:

```json
{ "profileId": "incognito", "url": "http://localhost:3001" }
```

- Supplying `profileId` always creates a new tab; it cannot be combined with `tabId` or `reuseExistingTab: true`. Later agent actions use the new tab, and the original tab keeps its profile and login. Unknown profiles are rejected rather than created.
- A new tab shares cookies with other tabs in its profile. Incognito is also shared within an environment until the app closes, so use separate blank profiles for independent tasks.
- Both the server and desktop must support explicit profile selection; an older desktop cannot handle it.
