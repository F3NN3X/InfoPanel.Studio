---
id: profiles
title: Screens and the grid
icon: aspect_ratio
related: [zones, themes, kiosk]
verified: 1.3.0-beta.36
---

A screen (profile) is a design for one display size. Its grid decides where widgets can go.

## Managing screens

Open **Screens** from the sidebar, from **Manage screens…** or **Screen settings…** (Screens on the screen you are editing) in the screen name's list, or from a size link.

- Each screen is a card: a small picture of it, its name, any badges and a line such as `1920 × 550 · 3 pages`. A screen made here has no kind badge; **InfoPanel** marks a screen that is one InfoPanel profile and **Mixed** one that has both kinds of page. An InfoPanel screen is drawn live; the others show a screenshot of the first page. The screenshot of the screen you are editing updates a couple of seconds after you stop editing and when you save. The others are drawn in the background the first time. Screenshots are kept in this browser only, so a new browser draws them again.
- Click a card to select it; its details open on the right. Clicking a card doesn't change which screen your displays show. **Open** on a card (or in the panel) opens the screen in Edit, whether it is a grid or one InfoPanel profile.
- **Search** finds a screen by name, kind or size (`1920x480` works). The **Show** menu next to the sort narrows the list to **All**, **Studio** or **InfoPanel** screens; a Mixed screen shows under both. It appears once you have an InfoPanel screen. **Sort** by last edited (the default), name, size or your own order. Last edited starts counting from the first edit you make in this version, so older screens come last until you change them.
- Badges: **Default** marks the screen the app opens on and **Default · best fit** the one the window picks when no screen is chosen (see [Which screen opens](profiles#which-screen-opens)). **On 2 displays** means displays show that screen right now, and leads to their card. Default is what you chose; On is what is on the displays at this moment.
- The list is a grid of cards or, with the **List** button, rows. A row also shows the widget count and a small map of each page (two pages or more) that opens Edit on that page, and the grid cards leave both out.
- **New screen**, the one button in the bar, opens the **New screen** page in place of the cards: the screen templates beside a panel with the preview, size, variant and name (see [Screen templates](profiles#screen-templates)), and above them **Blank grid**, **The sample layout**, **An InfoPanel profile** and **Import a file**.
- The **⋯** next to it in the bar has **Import**, **Import .infopanel** and **Export & back up…**. **Import .infopanel** brings in an InfoPanel profile file as a new screen and opens it. **Import** opens the Import door (see [Importing and exporting](import)); a `.json` file saved with **Export** on a screen becomes a new screen with a name of its own if one is already taken. All three are also in Ctrl K. A screen list with no screens has **New screen** and **Import .infopanel** buttons.
- **Backups**, under the list, says how many InfoPanel profiles saved in My library no screen uses yet, and how many of those are backups (`2 saved (1 backup)`). It opens **Library › Screen backups** when there are backups, else **InfoPanel profiles**, where you place one as a new screen, duplicate it, rename it (its name field) or remove it. Removing asks first and can't be undone with Ctrl+Z, but a file that any screen still uses is kept.
- Right-click a card for the same menu as its **⋯** button. A screen card's menu, in four groups, has:
  - **Open**, the same as the card's **Open** button, and **Show on display**;
  - **Rename**, **Duplicate**, which adds "‹name› copy" below it, and **Export**, which opens the Export & back up sheet on that screen;
  - **Screen settings…** and **More**: **Use on touch panel** in the desktop app, **Always open this one**, **Move earlier** and **Move later** (which set the order that **Your order** sorts by) and **Copy kiosk link**;
  - **Delete**, which is off for your last screen.

  **Always open this one**, **Move earlier**, **Move later** and **Copy kiosk link** are in Ctrl K too, for each screen.

  Delete asks first and says what goes with the screen: its pages, widgets and InfoPanel canvases, and whether the app opens on it or kiosks show it. Deleting the screen the app opens on makes the app open on the best fit. Afterwards the **Undo** in the message, or Ctrl+Z, brings the screen back with its InfoPanel canvases.

A fresh install has one blank screen, **Main display**, at 1920 × 1080 with a 12 × 6 grid in Scroll mode. On the empty canvas, **Use sample layout** builds a 1920 × 550 sample you can take apart.

## Screen templates

**New** opens **New screen**, one page. The templates fill the left, and the panel on the right shows the one you picked: a preview at its size, then **Size**, **Variant**, **Sensors** and **Name**. Press **Create screen**, or Enter, whenever it looks right. **Cancel** or Esc goes back to Screens without making anything.

- **Screen** and **InfoPanel profile** at the top switch what the page makes. A screen is a grid of widgets with live data; an InfoPanel profile is a free canvas of InfoPanel items, new or imported (see [InfoPanel profiles in Edit](infopanel-editor#a-new-profile)). Switching starts the size, name and search over and keeps your template when the other kind has one of the same name.
- The row above the templates is always in view: **Blank grid** (an empty grid at 1024 × 600, picked like a card), **The sample layout**, **An InfoPanel profile** (the same as the switch) and **Import a file**.
- **Search** finds a template by its name, its description, the widgets it uses or the sensors it reads, so `fps` finds the ones that show your frame rate. Enter in the search picks the first one it found. When nothing matches, **Start blank** or **Clear search**.
- Click a card to pick it, double-click to make it at once at the size it shows, or use the arrow keys to move from card to card. The dots under a card are its variants: click one to pick the template in that variant.
- A card's sensor count says how many readings it uses. Amber `7/8` means one of them isn't on this PC; `?` means the Data API can't be reached, so nothing can be checked yet.
- **Recently used** at the top lists the last three templates you made a screen from, in this browser.
- When the window is narrow the page has two steps instead: **Pick**, then **Adjust size and look**. **Create screen** works from either.

| Template | What's on it |
|---|---|
| **General** | Clock, weather, CPU, GPU and RAM gauges, network and now playing, on frosted glass |
| **Gaming** | An OSD strip, the frame rate, frame pacing, the game you're playing and your friends. A second page, **System**, has the GPU, the CPU, temperatures and power |
| **Work** | Clock, calendar, weather, processes, system status and your coding agents |
| **Hardware** | Core heatmap, GPU rings, temperatures, fans, power draw and drives, in the HUD skin |
| **Media** | Now playing, a visualiser, the volume mixer, whether OBS has you live or recording, and the system state |
| **Minimal** | A big clock with the date and three readings: CPU and GPU temperature and RAM load |
| **Status bar** | One bar with the time, load, temperatures and network, for thin strip displays |

With them are 17 templates that copy the look of the InfoPanel profile templates of the same names: Graphite, Glass, Neon, Paper, Mono, Terminal, Clock, Cores, Deck, Meters, Orbit, Tower, Ticker, Readout, Console, Frost Bar and Quota. They are real widgets, not a picture, so they keep up with the sensors and you can change any widget. Each has the palettes of its original. A reading this PC doesn't have is replaced by a similar one the screen doesn't show yet, or left out, and the zones next to it take its room.

- The templates are listed by shape: **Standard**, **Wide**, **Strip** (4:1 or wider) and **Tall** (narrower than square), the shape of your size first. A template that fits that shape is listed there; one that doesn't is listed under its own. The chips above the cards show one shape at a time, each card drawn at a size of that shape, and say how many templates fit it. **A–Z** lists them all by name instead.
- Each card is a picture of the template at the size written on it, taken while you look at the list. Until it arrives you see a plan of its widgets. A template has its own arrangement for each shape it fits, so a tall screen gets a column and a strip gets a row.
- A template comes at the size its card shows: **Status bar** at 1280 × 160, **Tower** at 480 × 1920, General at 1024 × 600. **Blank grid** starts at 1024 × 600, or at the size of the screen you are editing when that is one of the presets. The size you'd get is marked with a star in **Size**, and the line above it says **Follows** and the template's name.
- **Size** lists the panel sizes by shape, with the panel each one is in its tooltip. Type any width and height under **Custom**: whole pixels from 1 to 8192. Once you pick or type a size yourself it says **Set by you**, and picking another template keeps your size. **Use** and the template's size goes back to it.
- A template can be made at any size. At a shape it isn't made for, a note says how its widgets are squeezed, with **Use its own size** to go back, and the cards that don't fit your size are tagged, for example **Tall only**.
- The template brings its theme as the screen's own: colors, background, widget skin and effects. Change them in **Theme** with the screen as the level.
- Every template has a size it is made for, and its text and readings are sized for that size. At a smaller or larger size they shrink or grow with it (down to 60 % and up to 160 % of their size), so a template no longer overflows on a small panel or looks tiny on a big one.
- The grid is split to suit the size. A strip twice as long for its height gets twice the columns, so widgets keep their shape and the ones you add later get sensible boxes.
- Widgets that read one sensor, such as Minimal's three readings, find this PC's sensor for it. A reading that isn't found is named in the message after **Create**; pick its sensor in the inspector.
- Creating the screen is one step, so Ctrl+Z removes it again.

The first-run setup's **Start from a template** offers the same templates at the size you picked.

## Screen settings

Select a screen's card in **Screens**. The panel on the right holds the settings of that screen. The theme is in **Theme** in the sidebar.

| Group | What it does |
|---|---|
| **Size and fit** | **Size preset** offers 1920 × 550, 1920 × 1080, 2560 × 720, 1280 × 400, 1024 × 600 and 800 × 480; a size that isn't a preset shows first. **Width** and **Height** hold the exact pixels. **Match this window** takes the studio window's size. **When it doesn't fit**: **Fill** stretches rows so the whole grid fits the screen height, **Scroll** keeps rows 120 px tall and the page scrolls. |
| **Grid** | A closed part of **Size and fit**: 2 to 24 columns and 1 to 24 rows. A change that would push a widget off the grid is refused. The preview draws the grid with its gap and padding. **Gap** (default 12 px) and **Edge padding** go to 64 px on the sliders, and the boxes accept up to 200. |
| **Shown on** | Whether the app opens on this screen, with a **Settings ↗** link to where that is chosen, which kiosks show it now, and **Copy kiosk link**, which opens a small box for the display name. |
| **Advanced** (closed) | **Switch with the app in front**: **Programs**, such as `Code.exe, obs64.exe`: while one of them is in front on this PC, a display of this screen's size switches to it. Empty is off. See [Profiles that follow the app in front](kiosk#profiles-that-follow-the-app-in-front). |
| **Performance** | The frame-rate cap and **Animations** for this screen. The chip says whether they are the built-in values or changed here. The rendering switches (**Ring glides**, **Limit blur**, **Blur inside widgets**, **Live graph glow**, **Pixel shift**, **Idle dim**, **Effects**) are under **Advanced**. |
| **Pages** | **Rotate pages** and **Every** (3 to 3600 seconds) step the kiosk through the pages. **Add page**, drag a page's handle to reorder it (the page tabs follow), switch it in or out of the rotation, or **Open** it in Edit. |

The theme, colors and background are in **Theme**: pick the screen at the top and pick a theme, turn a basic or change an advanced group to give this screen its own. See [Themes](themes#the-theme-view).

## Pages

A screen holds one or more pages that share its grid. See [The studio](studio#pages) for the page tabs and rotation.

A page of an imported InfoPanel profile keeps every item at the pixels InfoPanel had it, over a grid of cells about 100 px wide, where Studio widgets sit. See [Studio widgets on a profile](infopanel-editor#studio-widgets-on-a-profile) and [Page settings](studio#page-settings).

Changing an InfoPanel profile's size keeps every item where it is. The message that follows has **Scale contents**, which scales the items by as much as the screen changed.

## Which screen opens

**When the app opens**, under **Settings › Dashboard › Startup screen**, decides which screen a display shows. In **Screens**, **Shown on** has a **Settings ↗** link to it.

- **Best fit for the window** picks the screen whose size is closest to the window. Keep one screen per physical display and each one opens the right screen.
- **Always** followed by a screen name opens that screen whatever the window size. You can also use **Always open this one** in a card's **⋯** menu.

**Copy kiosk link** gives an address such as `http://127.0.0.1:3922/?kiosk=1&profile=…`. Open it on a kiosk to pin that kiosk to the screen; on another device use this PC's address instead of `127.0.0.1`.

## Named displays

Give a display a name and you can choose its screen from the studio, with no new link to type on the kiosk. Press **Copy kiosk link** and fill in **Display name (optional)** in the box that opens: letters, digits, `-` and `_`, up to 32 characters. The link then looks like `http://127.0.0.1:3922/?kiosk=1&display=hall`. It doesn't pin a screen, because a pin would win over your choice.

To set up a display on InfoPanel, add a web page profile and paste the link as its URL. Each web page profile needs its own name in the link, since InfoPanel's web pages share one browser storage and the address is the only thing that tells them apart.

## Displays

**Displays**, on the left of **Screens**, has one row per display, online or not. A named display shows up the first time its link opens. Each row has:

- A small picture of the screen it shows, and its name with a **Live** or **Offline** badge. The kiosk on this PC with no display name is **This PC**; another one without a name is **Kiosk · its address**. A touch panel's display has the panel's name. Hover a row to see the kiosk's address.
- One line under the name, such as `Touch ready · connected 9 h · cycling paused`: its touch panel's state (**Touch off**, **Touch needs driver**, **Touch not paired**, **Touch panel not connected** or **Touch ready**; a display on another device has none), how long it has been connected (or `last seen 3 h ago`), and whether the screen's pages cycle (`cycling every 30 s` or `cycling paused`, on every display showing it).
- **Shows**: the screen, and while it's live the page. **Follow default** shows what **When the app opens** says; a screen from the list always shows that screen. If you delete the screen, the display goes back to following. Only a named display can be given a screen here.
- **⋯**: **Pause cycling** or **Resume cycling**, the screen's rotation settings, **Set up touch** (or **Identify** and **Calibrate…** for a ready panel; see [Touch panels](touch)), dim, Dynamic Island, reload, **Open kiosk view**, **Remove…** for a touch panel and **Forget display**, which removes the row until its link opens again.

**Add display**, beside the **Displays** heading, opens the kiosk address to open on a new display, with **Copy**, a note for using this PC's address from another device, and **Open kiosk view**. **Add display: copy the kiosk link** is in Ctrl K too.

## Show a screen on a display

A screen's **⋯** menu has **Show on display**, with every named display, and **Use on touch panel** under **More** in the desktop app. **On 1 display** on a screen's card leads to that display's card and lights it. A screen no display shows says **Not on a display · Show on…**. A screen's **Shown on** panel lists the displays set to it and has **Show on…** too. Only a kiosk on this PC shows its address.

A `?profile=` pin in a link still wins over everything else, then the display's screen, then a screen switched from **Live**, then **When the app opens**.

A display can still show another screen when its kiosk URL has `?profile=`, or when the screen is switched from **Live**. Its card then says **Pinned by its link**.

Which screen you're editing belongs to this studio only. It isn't saved in the config, and it doesn't change what your displays show. **New**, **Duplicate**, **Import…** and importing an InfoPanel profile all switch the studio to the new screen.

:::tip
Changing the grid keeps widgets where they are in cells. If you halve the columns, widen them afterwards or they will look narrow.
:::
