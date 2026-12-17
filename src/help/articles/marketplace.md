---
id: marketplace
title: Marketplace
icon: storefront
related: [widgets-page, widgets, themes, updates]
verified: 1.4.0-beta.3
---

Find widgets and themes other people made on Themely, install them in one click, keep them up to date, and test your own packages before you publish them.

Open **Marketplace** in the sidebar (on a phone it is under **More**). The page has three sections, **Browse**, **Installed** and **Developer**, and **Sign in to Themely** at the end of its bar.

## Browse

The list is Themely's catalog. The app checks Themely's signature on it before it shows anything, so what you see is what Themely signed. Search by name, id, author or description, narrow it to **Widgets** or **Themes**, and show **Everything**, **Installed** or **Updates**.

- **Sort**: **Recommended** (updates and pulled packages first, then the most downloaded), **Most downloaded**, **Top rated**, **Newest** or **Name**. A rating counts for more once more people have given it.
- **List and grid**: the two buttons beside the sort switch between rows and cards. The app remembers your choice.
- **Popular**: the most downloaded packages have a **Popular** badge, and on the plain browse (no search, everything shown) they have a row of their own at the top.

Downloads, ratings and prices come from Themely's store pages. The app refreshes them about once an hour. They only order and decorate the list: nothing about trust depends on them.

Pick a package to see its description, its author (a check mark means Themely verified them), how it was reviewed, its size and changelog, and what it can do.

## Installing

**Install** first lists what the package can do: which sensors it reads, whether it keeps data of its own, and anything that reaches past this computer, such as fetching from the web or running code on the app's server, which is marked. Nothing installs until you agree. A package that asks for nothing installs at once.

The app downloads the file from Themely, checks it against the catalog, checks Themely's countersignature and the permissions, and only then installs it. A widget you installed is in the **Add** panel with the other widgets, and **Add to screen** on its page places it on the screen you are editing.

**Paid packages** need you to sign in. **Sign in to Themely** shows a code: open Themely in your browser, sign in there and enter the code, and the window finishes by itself. The app keeps that sign-in on this computer only, and uses it only to download what you bought. **Sign out** forgets it; you can also revoke it on Themely under Account settings › Security › Connected apps. If you haven't bought a package yet, **Buy on Themely** opens its store page.

**Remove** uninstalls a package. Any screen that used a widget from it shows an empty card where it was.

An installed **theme** is on the **Theme** page under **Yours**, marked **From Themely**, and applies like any other theme: to a screen, a page or a widget (see [Themes](themes)). Removing it there, or here, puts what wore it back on Classic.

## Installed

**Installed** lists every package on this computer: from Themely, from a file, and folders you are testing. Each says where it came from (**From Themely**, **Signed by …**, **Unsigned file**, **Local folder**) or why it is off (**Changed since signed**, **Pulled**, **Refused**), and what it can do. **Add to screen** places a widget; **Remove** uninstalls it.

**Install from file…** takes a package `.zip`. The app checks it first and shows what it is, who signed it and what it can do, before anything is installed; a file that replaces an installed version lists only what the new one adds. Install it only if you trust where it came from when nobody signed it.

## Updates

With **Update automatically** on (it is on unless you turn it off), the app checks Themely a couple of minutes after it starts and every six hours. An update that asks for nothing new installs by itself. An update that asks for more, say a new sensor or web access, waits: it shows **Update asks for more**, and its page marks what is new. **Update to …** asks you first.

**Check for updates** checks now, **Update N** installs every update that is ready, and the bar says when the app last checked. A check says "Everything is up to date" only when it checked every package from Themely and none failed. If an update fails, the message names the package and why, the bar lists it with **Retry**, and the bar shows the last successful check beside the last attempt. Retry looks at each package again first: it skips one you removed or already updated, and asks before an update that wants more permissions.

Only a package that is still the exact copy the app installed from Themely updates from Themely. If you remove it, or install a file with other contents under the same id, it stops. A package you load from a folder under **Developer** pauses its updates until you forget the folder. A package the app can't tie to Themely shows **Source unconfirmed: update it yourself**; it keeps working, and **Update to …** on its page still works.

## Pulled packages

If Themely takes a version back, because it broke something or did something it shouldn't, the app turns it off on every screen and shows **Pulled by Themely** with Themely's reason. It stays off even without a network. Update it when a fixed version comes, or remove it.

## Developer: start from an example

**Start from an example** downloads a package to change: a **Widget** (a script with a ring, a trend and settings), one that
**Reads a server** (Proxmox, over an API token) and a **Theme**. Unpack it, change its id to your publisher name, and load the
folder below. The walkthrough for authors is `widgets/README.md` in Sidegrid's repository, InfoPanel.Studio on GitHub.

## Developer: test a local package

For authors. **Developer** loads a package folder (one with `widget.json` or `theme.json`) straight from this computer: **Choose folder…**, or paste its path and press **Load**. The folder runs the same checks Themely runs, and a problem is listed under the folder. Each saved edit shows on screen within a few seconds, with nothing to reinstall.

- **Add to screen** places a widget on the screen you are editing. A theme folder is on the **Theme** page under **Yours**, as **Local folder (testing)**.
- **Stop testing** forgets the folder. The folder itself stays as it is.
- **Package for Themely…** says whether the folder is ready (it passes, it is signed with your publisher key), saves it as the ZIP Themely takes and opens Themely's page to submit it.
- A folder with the same id as an installed package takes its place while you test it.
- An unsigned folder runs, since it is yours. A signed one whose files changed after signing shows **Changed since signed** and stops running: sign it again, or delete `package.minisig` while you work.

The section ends with the commands to check, sign and pack a package for Themely.

## Limits

- A theme package's effect script runs only when Themely reviewed or checked the package, or when it is your own folder under test, and only while pack scripts are on.
- The Marketplace needs a build that holds Themely's key. A build without it says so, and only **Developer** works.
