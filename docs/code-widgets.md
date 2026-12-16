# Writing a code widget

A code widget is a widget package with your own JavaScript in it. InfoPanel Studio runs it in the studio and on every kiosk that
shows it, with the same access as a built-in widget, so it only ever runs when it is signed by a key the user trusts. This page is
for authors: how to build one, sign it, and get it onto a screen.

If you can build what you want from Studio's own blocks, make a recipe instead (the Widgets page's **New widget**). A recipe needs
no code, no key and no trust.

> **Code widgets are deprecated** (widget and theme packages, decision 4). A code widget's `widget.js` runs in the page with the same access
> as a built-in widget. Widget packages (`plugin.<publisher>.<name>`) run their script in a sandbox instead: a QuickJS guest in a
> shared worker whose output the app checks and draws with its own kit, so themes apply. Code widgets keep loading for one or two
> releases, and the Widgets page now says they are being retired. New widgets should be packages; convert existing ones as below.

## Converting to a widget package

1. **Start from `widgets/example`.** Copy it, set `widget.json`'s `id` to `plugin.<your publisher>.<name>`, its `title`, `version`
   and `minAppVersion`, and `size` from your definition's `defaultSize` and `minSize`.
2. **Reads become a grant.** Your definition's `reads` go in `widget.json`'s `reads` (sensor key prefixes). The guest gets only those
   readings; there is no `fetch`, DOM or storage beyond what the SDK gives it (`widgets/example/infopanel.d.ts`).
3. **Settings become manifest settings.** Each of your settings becomes an entry of `settings` (`text`, `number`, `toggle`,
   `choice`, `multi`, `color`, `sensor`); the studio's inspector shows them under Options.
4. **The component becomes a view.** Instead of a React component, `widget.define({ init, update, view, on, every })` returns a UI
   tree from the kit (`text`, `metric`, `ring`, `bar`, `spark`, `stat`, `icon`, `grid`, `box`), free markup, a canvas or controls,
   with scoped CSS beside it (`widget.css`). Events come back to `on`.
5. **Test it** in **Marketplace › Developer** (Load a folder; edits show live), then sign, pack and submit it as
   [publishing-packages.md](publishing-packages.md) describes. The id changes (`ext:` to `plugin.`), so placements of the old widget
   don't move over by themselves: add the new one to a screen and remove the old one.

## What a package is

A folder (or a `.zip` of it) with:

- `manifest.json`: `format`, `kind: "code"`, `id`, `version`, `author`, `name`, `publisher`, `entry: "widget.js"`, `files` (every
  other file with its size and SHA-256) and `signature`;
- `widget.js`: one ES module, your bundle;
- `images/<name>.png|jpg|webp`, if you need any.

The id is `ext:<publisher>.<name>`: lowercase letters, digits and hyphens, a publisher of up to 32 characters and a name of up
to 48. A package is at most 512 KB, a file at most 256 KB.

## The bundle's contract

`widget.js`'s default export is a function. Studio calls it with its SDK and expects a widget definition back:

```js
export default function widget(sdk) {
  const h = sdk.React.createElement;
  return sdk.defineWidget({
    name: "CPU ring",
    reads: ["libre."],
    defaultSize: [2, 2],
    settings: [{ type: "text", key: "label", label: "Label", default: "CPU" }],
    render: ({ sensors, settings }) => h(sdk.Ring, { value: sensors["libre.cpu_total"]?.value ?? 0 }, String(settings.label)),
  });
}
```

- Your bundle carries no React of its own. Use `sdk.React` (`createElement`, `Fragment`, `useState`, `useEffect`, `useMemo`,
  `useRef`), so hooks and the theme work. With JSX, compile it to `h` (see below).
- `reads` lists the sensor key prefixes you need (at most 16); `render` gets the readings under them and the option values.
- `settings` are the options people change in the studio's Content tab: `boolean`, `number`, `text` or `select`, at most 16.
- Studio draws the card around `render` (title, theme, pack), as for a built-in widget. The SDK's `Ring`, `Num`, `Bar`, `Icon`
  and `Empty` draw in the theme's look; `sdk.format(reading)` writes a reading with its unit. Anything you colour yourself reads
  the card's token contract (`var(--w-fg)`, `var(--w-muted)`, `var(--w-card)`, … : [theming.md](theming.md)), never a fixed colour,
  so a light pack gives your widget a light card with dark text.

Studio checks what your function returns before it registers anything: a wrong shape, or a function that throws, draws "Widget
not available" with the reason. If `render` throws while it draws, only your widget's zone shows the error.

The types are a download: the Widgets page's **Widget SDK types (.d.ts)** link, `infopanel-widget-sdk.d.ts`. Import from
`infopanel-studio/widget-sdk`; your editor needs `@types/react` for the React types it names.

## Building

Any bundler that writes one ES module will do. With esbuild:

```
npx esbuild src/widget.jsx --bundle --format=esm --jsx=transform --jsx-factory=h --outfile=my-widget/widget.js
```

Keep React out of the bundle: with the classic JSX transform and `h` taken from `sdk.React.createElement`, nothing imports it.
The repo's example, `tests/fixtures/widgets/example/` (`widget.jsx` and `build.mjs`), is built this way.

## Signing

A code widget must be signed with a minisign key (Ed25519). The signature covers the manifest, and so every file's hash.

1. Make your key once, and keep the secret half to yourself:
   ```
   minisign -G -p my-widgets.pub -s my-widgets.key
   ```
2. Write `manifest.json` without `files` and `signature`, then sign the folder:
   ```
   node tools/widgets/sign.mjs my-widget --key my-widgets.key --password-env MINISIGN_PASSWORD
   ```
   It lists the files with their hashes and adds the signature. Sign again after any change: one changed byte refuses the package.
3. To sign every package in a folder at once, and only those that changed:
   ```
   node tools/widgets/sign-all.mjs my-widgets/ --key my-widgets.key --publisher my-name
   ```
   It skips packages whose signature still verifies and whose files are unchanged, asks for the key's password once (or reads
   `MINISIGN_PASSWORD`), refuses a code widget of a publisher your key does not sign for, and checks every new signature with
   your public key. `--check` signs nothing and exits 1 while anything needs signing; `--force` signs everything again.

## The publisher rule

A key signs only for the publisher names it holds. When a user trusts your key they give it your publisher names (Settings ›
Widget publishers), and from then on that key signs `ext:<those names>.*` and nothing else. So pick your publisher name once and
keep it. The names `infopanel` and `infopanel-studio` are the owner's and `themely` is Themely's: no other key can hold them.

An installed signed package is replaced only by a package signed with the same key; anything else is refused until the old one
is removed.

## How it reaches a screen

1. The user adds your public key in **Settings › Widget publishers** (the desktop app's Settings window), with your publisher
   names. This is the only place a key is trusted: never an import, never a prompt, never the Widgets page.
2. They import your `.zip` on the Widgets page. The server checks the signature on import and again on every read.
3. It shows under Imported with "Signed by <name> · not reviewed" in amber, and can be added to a screen. Kiosks on other devices
   that show that screen run it too.

The user can turn one widget off (**Turn this widget off**) or every code widget (**Third-party code widgets**); both are kept by
the server, so every screen obeys them. The server's own `USER_CODE_WIDGETS=off` does the same and cannot be undone from the page.
If the file that holds these switches is damaged, every code widget is off and the Widgets page says so. Switching **Third-party code
widgets** on then leaves each stored one turned off: turn on the ones you want.

## The owner's key

Widgets signed with the owner's key show "Signed by InfoPanel Studio · reviewed". That key is built into the app. It is the owner's
alone and is not the updater's key; see [security.md](security.md) under "Widget publisher keys".
