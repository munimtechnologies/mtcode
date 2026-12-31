# Appearance and themes

In **Settings → Appearance** choose light, dark or system mode and a theme for each. Mobile keeps separate themes and font settings. Android 12+ can use wallpaper colors with **Material You**.

MT Code ships wearing its own theme, first in the library: the stock light palette paired with a charcoal-and-blue dark one. The card next to it, **T3 Code**, is the palette the app wears with no theme installed — T3's own light and dark pair — so the original look is one click away.

- Enable **Composer context** on web or desktop to keep branch controls after the first message.
- **Render math** typesets LaTeX in replies and Markdown previews and is on by default in MT Code. Escape literal dollar signs with `\$`.
- Set **Panel animations** to zero for instant transitions.

## Sidebar sky and app icon

**Local day, night & weather** is the shipped default. Choose **Sidebar artwork** in Appearance for a fixed sky instead, or **Local day & night** to follow only sunrise and sunset. The weather mode also follows clouds, rain, snow, fog, and storms. Both modes include dawn and dusk, and the send button follows the selected artwork.

- **Location**: Search for a city or choose **Use my location**, which asks the device first and falls back to a lookup of your network address when the device will not say. Approximate coordinates are stored only on that device; set a location on each device where you use an automatic mode. **Clear location** removes them.
- **Weather**: Coordinates are sent to [Open-Meteo](https://open-meteo.com/) for daylight and weather, falling back to MET Norway and then wttr.in when Open-Meteo does not answer; the attribution link names the provider that did. Weather refreshes every 15 minutes while the app is visible. If no provider answers, the app keeps the last sky or shows Night sky until it can update.
- **App icon** (desktop): Set **App icon → Match sidebar artwork** to put the same sky behind the white MT mark, or choose a fixed sky or a separate local day/night/weather mode for the icon. This changes the running Dock or window icon, not the installed app bundle or the mobile launcher icon. With no sidebar artwork, Match sidebar artwork uses the default app icon.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Appearance** to edit a palette, import a T3 Code or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors.

On mobile, choose **Add theme** in **Settings → Appearance** to create a theme, or to add a T3 Code or VS Code theme from a file or copied JSON. It stays on that device. Custom CSS and syntax colors do not apply on mobile.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `t3 theme set t3-chat` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

Ask a Full access agent to publish an environment theme or arrange sidebar rows. Change rows afterward under **Appearance** or **Thread rows** on mobile.

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or local [background service](./background-service.md) when the built-in local environment is off). Hosted `app.t3.codes` and remote connections do not apply them.

Select a published theme in **Settings → Appearance** to track server updates, or **Duplicate** it for an independent editable copy.

Manage the server default from the CLI:

```bash
t3 theme set nightfall   # Set default and switch connected/reconnecting clients once
t3 theme clear           # Remove the default without changing current client themes
t3 theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.t3/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `t3 theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—T3 Code generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
