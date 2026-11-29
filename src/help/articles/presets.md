---
id: presets
title: Layouts and presets
icon: auto_awesome_mosaic
related: [widgets, panels, themes, profiles]
verified: 1.3.1-beta.8
---

Starting points you can drop in and adjust: whole pages, single panels, widget views and looks.

| Kind | Is | Find it |
|---|---|---|
| Layout starters | One sensor-free panel; each widget asks for a sensor | **Add › Layouts** |
| Panel presets | One panel already bound to sensors (samples) | **Add › Panels** |
| Panels | Panels you saved | **Add › Panels** (under My panels), **Library › Panels** |
| Widget presets | One widget's view, settings and size | **Add** (the "N presets" on a widget's row), the **Preset** row of a placed widget, **Library › Widget presets** |
| Widget looks | One widget's look | Style tab, **Start from a saved look**, **Library › Widget looks** |
| Themes, saved themes and template themes | A whole theme for a screen or a page | **Theme**: **Browse themes** and **Saved and template themes** |
| Colors | One part of a theme | The **Colors** row of **Advanced** in **Theme** |

## Layout starters

:::generated presets.layouts

## Panel presets

:::generated presets.panels

:::note
Panel presets were built against one PC's sensors. Expect to re-pick some sensors.
:::

## Widget presets

Most widgets come with presets: named views of the widget, each with its own size and settings. Weather has Full, Now, Forecast, Minimal, Glance and Week; FPS Monitor has Frame-time graph, Gauge, Trend and Frame pacing. A widget with several shows **N presets** in **Add**; click it to list them, then click one to add it or drag it onto the canvas. A recipe widget's presets are listed the same way.

For a widget on the page, the **Preset** dropdown in its inspector, above the tabs, shows the preset that matches and lists the others. If you change a setting a preset sets, it reads **Custom**. Picking a preset is one undo step. It sets the view and the settings the preset names and leaves the rest; tick **Also use the preset's size** in the dropdown to resize the widget too.

**Save as preset**, beside the Preset label and in the dropdown, keeps the widget's view, settings and size under a name you give. It appears under **Yours** in the Preset dropdown, as a row in Add for that widget, and in **Library › Widget presets**, where you can rename, duplicate or delete it. **Save as style** keeps only the widget's look (see Widget styles below).

## Widget styles

A widget style is how every widget is drawn (a skin in saved files). Pick one on the **Theme** row of the theme card in Theme, for a screen or a page, or per widget in its Style tab. Picking one is a single undo step and keeps the colors, corners, background and fine-tune.

:::generated presets.appearance

## Saved themes and palettes

**Save as new theme** in the **⋯** menu of Theme, or **+ Save current look** in **Saved and template themes**, keeps the level's colors, theme, corners, background and fine-tune. **Browse themes** and **Saved and template themes** apply a theme, a saved theme or a template's theme to a screen or a page; it brings its background unless **Keep my background** is on. On a page a theme brings its look and fine-tune only. Rename, duplicate or delete a saved theme from its **⋯** there.

**+ Save current colors as a palette** in the Colors picker keeps the 19 color tokens as a palette of your own. See [Themes](themes).
