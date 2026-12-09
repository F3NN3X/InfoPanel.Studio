# Documentation

The project overview, install steps and server endpoints are in the [top-level README](../README.md). Help for
using the app is inside the app itself (the Help view).

- [Creating a theme](creating-a-theme.md) - **start here for a new theme**: which kind to make, the folder, colours, card,
  data styles, variants, pack CSS, the checks and the theme audit, reading its findings, publishing, and a checklist.
- [Creating a widget](creating-a-widget.md) - **start here for a new widget**: built-in or package, the folder and its files,
  laying out for every size, the colour rules, Classic's parity, the tests and the audit, and a checklist.
- [Customization guide](customization-guide.md) - making a widget look the way you want from the studio: scaling,
  alignment, colours, borders, custom CSS, themes and backgrounds, fonts, and the Dynamic Island.
- [Theming: the token contract](theming.md) - the `--w-*` colours every widget and plugin reads from its card, the order of
  precedence from the screen's Look to a widget's own override, and the checks that hold it.
- [Building an advanced theme pack](building-an-advanced-theme-pack.md) - the Cyberspec theme package step by step: colours and
  variants, pack CSS, frames, effects, motion, an effect script, signing and testing.
- [The Widget QA page](widget-qa.md) - every widget at every size from fixture data, with its checks: working on one widget
  (focus, its own settings and data, a free size), the demo data every widget draws from, and the loop with Claude (`npm run qa:widget`).
- [Widget catalog](module-catalog.md) - every widget, its picker name, size, data keys and options, its presets, and the
  recipe and code widgets you can add on the Widgets page.
- [Writing a code widget](code-widgets.md) - for authors: the package, the bundle's contract, signing, the publisher rule and how
  a signed widget reaches a screen.
- [Widget and theme packages](plugin-packages.md) - widgets and themes as packages: the decisions (no iframes, a QuickJS guest, Themely as
  marketplace and signer), the tiers, the rules and the phases.
- [Package format](package-format.md) - the format widget and theme packages share: `widget.json`, `theme.json`, archive
  rules, grants, signatures and the Themely catalog, with the `ips-package` checker.
- [Writing widgets](../widgets/README.md) - the walkthrough: a first widget in ten minutes, choosing a tier (recipe, script,
  sources, connector), reading your own server, designing for panels, packaging and publishing.
- [Publishing a package on Themely](publishing-packages.md) - for authors: a publisher name and key, testing a package folder
  in the app (Marketplace › Developer), signing, checking and packing it, submitting, review, updates and refusals.
- [Themely contract](themely-contract.md) - the HTTP API between themely.dev and the app: the signed catalog, downloads,
  the revoke list, device sign-in, submissions and errors (Themely's document, mirrored).
- [Security model](security.md) - the trust model (this computer, the LAN, widget content), how the desktop app and
  the server are protected, and what was reviewed, fixed and deferred.
- [Desktop app](desktop/README.md) - building the installer, where its settings and logs live, and debug mode.
