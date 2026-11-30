---
id: widget-settings
title: Widget settings
icon: tune
related: [themes, widgets, custom-css]
verified: 1.3.1-beta.8
---

Every widget and panel has the same four tabs, filed by the question they answer.

| Tab | Answers | Holds |
|---|---|---|
| **Content** | What is on it? | Header (title, icon, widget type, visible), a package widget's Connection, the widget's own content sections, Fit (small sizes, density) |
| **Style** | How does it look? | Theme, Colors (with the widget's own colors), Typography (with Number glow: Auto keeps the theme's own glow, Off removes it, Soft and Strong set one, in the accent or a color you pick), Shape & spacing, Surface & effects, Border & glow, Advanced · CSS & locks |
| **Data** | Where do values come from? | Values, device and sources, Units & format |
| **Behaviour** | How does it react? | Thresholds, the widget's own behavior, Motion, Send to island |

Widget-specific sections come first in each tab, shared ones after. With nothing selected, the inspector shows the **Page** you are on: its name and icon, a **Look** card with the sections it customizes, **Show on kiosks now**, and links to the screen's layout, Theme and behavior. Theme lists the same sections in one ordered column.

Every Style section has a chip that says where its value comes from: **From ‹screen›**, **From theme**, **Changed here**, **Built-in** or **Locked** (see [Themes](themes#advanced)). Editing a row changes the section here. Click the chip, or the links under the rows, to **Reset to inherited**, **Change here** or open the level it comes from. With a section focused, Backspace resets it.

A widget with presets also has a **Preset** dropdown under the header, above the tabs; it picks a view and its settings in one step (see [Layouts and presets](presets#widget-presets)).

## Connections and API keys

A widget package that reads a server of yours (Proxmox, a NAS, a media server…) has a **Connection** section first on **Content**. Pick a saved connection, or **New connection…**: give its address, a username and the API key or token the widget's page asks for (its own steps and link are shown there), then **Save and test**. **Edit**, **Test** and **Delete** are beside the one you picked; one connection serves any number of widgets.

- **The key stays in the app's server**, encrypted for your Windows account, and is used only on requests to that address. No widget, script or page ever sees it: once saved it shows as **Key saved**, and you can only replace it or **Remove key**.
- A widget that can show **several servers** (one per Proxmox host, say) has **More connections** under the first: **Add another connection** picks a saved one, **New connection…** makes one, up to the number the widget allows.
- **Accept this server's own certificate** is for an `https://` address with a self-signed certificate, as Proxmox and many NAS boxes have. It is off unless you switch it on, and applies to that connection only.
- Only the address you gave is asked, and redirects are not followed. A widget's buttons that change something on the server (start a VM, pause a queue) only send the actions its package declares, and work from this computer.

## A widget package's console

On a widget package's **Data** tab, **Console** shows what its code wrote (the last 50 lines, warnings and errors in color), why it stopped if it did, and how long it takes per step against its limit. **Clear** empties it. It's there for authors testing a folder, and for finding out why a widget shows an error.

## Finding a setting

- Press the search icon at the end of the tab row and type. Results name the tab and section.
- A section with changes has a blue dot in its header. The reset button beside it clears those values.
- Open **More** at the end of a section for less common rows.

## Setting dots

A blue dot beside a row means its value differs from the theme: it is set on this widget. A row with no dot follows the theme. Hover the dot and it becomes a reset button for that row. A section and a tab show the same dot when something in them is set here; a section's dot opens a menu with the parent value, **Reset to inherited** and **Edit ‹level› ↗**.

## Common controls

| Control | Works like this |
|---|---|
| Thresholds | A green, amber and red bar with **Warning** and **Critical** sliders. Critical can't go below Warning. **Off** turns thresholds off. The quantity is Load, Temperature, Fullness, Audio level or Value. |
| Device | **Auto** first, with its rule and current pick (for example "busiest adapter"), then every detected device. Audio widgets let you tick several devices, and **Show** (All devices, Outputs or Inputs) narrows the list. Each device is tagged Input or Output. |
| Units & format | Temperature °C / °F, speed units, decimals, clock format. Set once in the theme. |
| Widget colors | Each color has a role (Series 1 to 6, OK, Warning, Critical, Accent) that follows the theme's Series colors and Status colors until changed. |

## Copying a look

The **Style** tab starts with a toolbar:

- **Start from a saved look** opens the built-in widget looks (Follow theme, Matte dark, Matte light, Frosted, Monochrome) and the ones you saved. Follow theme clears the widget's own look. Applying one writes its sections to this widget.
- **Save look** keeps this widget's own look in the Library (**Widget looks**).
- **Make this the theme for…** moves the widget's custom sections to **This screen** or **This page**, after a confirm that lists them. The widget then follows the theme again.

Right-click a widget for **Copy style** and **Paste style**.
