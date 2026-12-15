---
id: library
title: Library
icon: perm_media
related: [assets, gauges, import, themes]
verified: 1.3.1-beta.8
---

Everything you can reuse is here, yours and the built-in ones: Widget styles, Panels, gauges, images, videos, fonts, components, InfoPanel profiles, screen templates and InfoPanel templates. Gauges are built and edited on the **Gauges** tab of **Widgets**. Themes, saved themes and colors are in **Theme** (see [Themes](themes)), and the island's theme in the island settings (see [Dynamic Island and alerts](island-alerts)); the sidebar ends with a row, **Themes, saved themes and colors are in Theme →**, that opens Theme.

Open **Library** in the sidebar. It opens on **All yours**, then on the collection you used last. The header has search and **Add files…**, which opens the Import door (see [Importing and exporting](import)). Under it the toolbar shows the collection's name and count, **Grid** and **Shelves**, **Filter**, **Canvas files**, **Clean up**, a sort and **Select**, with a line about the collection beneath.

## Collections

The tree has three groups, and each folds shut (the Library remembers which). A collection with nothing in it is dimmed, not hidden.

- **Smart**: Everything, Recent, Not used, Large files, Suggested for theme and Duplicates.
- **Yours**: All yours (everything that isn't built in, saved Styles, panels and presets included), Images, Videos, Backgrounds, Icons, SVG templates, Gauges, Widget styles, Widget presets, Components, InfoPanel profiles, **Screen backups** and Fonts.
- **Built-in**: Panels, Screen templates, InfoPanel templates and Built-in fonts. Panels also holds what you saved, since most of what is in it ships with the app; your own show in All yours too.

**Screen backups** are the copies the app keeps of a profile before it updates it. Place one, edit it or duplicate it to bring it back. A gauge's backup is with the gauges.

## Filter and Canvas files

**Filter** holds the tags of what is on show (the most common seven, Wide, Dark and so on, which change with the collection) and **Used by**, which narrows the list to one screen's copies. A number on the button says how many filters are on. **Canvas files** swaps the page for the files the current screen uses (see [Assets and fonts](assets)); press it again to come back.

## Clean up

**Clean up · N** counts what could go: items no screen uses, large files and duplicates. It opens a list with **Not used**, **Large files** and **Duplicates**, each opening its collection, **Older versions** with **Update all** (items saved by an older version; each is rewritten in today's format after a copy of it as it was is kept), and **Remove these files…**, which removes every unused image, video and SVG after you confirm. A file that only a version update's backup or an unsaved draft in this browser uses stays. All of these are in Ctrl K too.

## Every upload is in My library

Every image or video you upload is in My library, wherever you uploaded it: Add files, a background, or an image widget. Files uploaded before this, and any upload that no item held yet, are added when you open the Library, and a message says how many. Each keeps its stored file and is named after it, for example "Upload 1a2b3c4d.png"; rename it to whatever you like.

## Not used

**Not used** lists what no screen uses: nothing placed from it, and for a file, no background, widget or canvas showing it. A card no longer says so; the detail's **Used on** does. In this collection, **Remove these files…** in the toolbar removes every image, video and SVG shown, after you confirm. Each file is checked again first, and one that a screen uses stays.

## Components

A component is a piece of a page you saved to reuse: a few items, a group, an element such as a Row or Drives, or on a screen's page widgets too. Save one in Edit with **Save to Library** on a screen's page (see [The studio](studio)) or on an InfoPanel profile (see [InfoPanel profiles in Edit](infopanel-editor)). **Components** lists them with a thumbnail of each. A component isn't a profile, so it doesn't appear under InfoPanel profiles or in Screens.

Drag a component onto the screen to get an InfoPanel group of its own, or onto an imported profile's page to merge its items there. **Place on this page** does the first in the free cell that draws it largest. Each placement counts as a copy, so the component shows as used, and removing it from the Library never deletes a file a placed copy still draws.

## Widget presets

A widget preset you saved with **Save as preset** in a widget's inspector is listed under **Widget presets**, with the widget it belongs to and its size. Select it to see its settings; it can be applied to the selected widgets of that kind, renamed, duplicated and deleted, each one undo step. It is also a row of that widget in Add. See [Layouts and presets](presets#widget-presets).

## Styles

Select a Style to see its settings. **Apply to selection** gives them to the selected widgets, and **Update from selection** replaces them with the selected widget's own look. Saved Styles can be renamed, duplicated and deleted; a built-in Style (Follow theme, Matte dark, Matte light, Frosted, Monochrome) can be applied and duplicated. All of these are one undo step.

## Panels and screen templates

**Add to screen** places a panel in the first free spot. The built-in panels can be duplicated into a panel of your own; your saved panels can also be renamed and deleted. Panels placed earlier keep their own widgets either way.

A screen template is a ready-made screen. **New screen from this** opens the New screen page with that template picked, where you choose the size, colors and name. **Duplicate** skips the page: it adds a screen made from the template, named "‹template› copy", to Screens at once, using the sensors on this PC. There is no list of templates of your own, so the copy is a normal screen and the template stays as it is.

## InfoPanel templates and built-in fonts

**InfoPanel templates** are the ready-made profiles the New InfoPanel profile page offers. **New InfoPanel profile from this** opens that page with the template picked.

**Built-in fonts** are the fonts every font picker offers. A card shows the font; Google fonts load when you look at them, and offline a system font stands in. They can't be applied from here: pick a font in Theme › Text or a widget's Typography. **Fonts** itself lists the font files you added.

## The right-click menu

Select a card and its details open on the right: a preview, the name (change it there), format, size and dimensions, the main action for that kind and a **⋯** menu with the rest (Add to canvas, Duplicate, Optimize, Export…, **Remove from library**). Below are **Used on** (each copy placed jumps to its place), Added, Stored as and the tags. Nothing is shown until a card is selected. Right-click an item for the same actions. The first row depends on what it is: Set as background, Open in editor (a gauge opens in Gauges), Edit profile, Apply to selection, Add to screen, New screen from this, Show font or Add to canvas. An InfoPanel template offers New InfoPanel profile from this. Other rows can include Add to canvas, Duplicate, Optimize, Export .gauge.json, Export… and, on a canvas, Add to this page…. Edit profile opens Edit on the screen and page that use the profile, or, for a profile nothing uses yet, brings it in as a new screen and opens it there. The cards show the profile itself. Save one from Edit with **Save to Library**; Add to this page… puts it on the current page. Your own items have **Rename** and **Remove from library…** (`Delete`); a saved panel has **Delete**. Built-in items have neither. Screen templates, InfoPanel templates and built-in fonts don't drag onto the canvas: use their buttons.

## Removing an item

**Remove from library…** asks for confirmation. The item leaves My library, and copies already placed stay where they are. Its file is deleted too, unless a screen, a canvas or another item still uses it. Confirm with **Remove**. An image, video or SVG stays in the library while a screen uses its file. When only an unsaved draft, a backup an update kept or an earlier version of an imported canvas still names the file, the message has **Delete anyway**: the file goes, and that draft or backup no longer shows it.

An image, video or SVG that a screen still uses can't be removed: a message says so and the item stays. Take it off the screen first, for example by clearing the background or the image widget.

## Deleting several at once

Press the **Select** icon in the toolbar and tick cards, or Ctrl-click to add one and Shift-click for a range. The toolbar shows how many are selected, with **Select all**, **Clear** and **Delete…**. Delete on a ticked card does the same. The confirm lists what goes and what stays, and why. Built-in items stay, since they ship with the app. An image, video or SVG that a screen uses stays, and each file is checked again just before it goes. Styles and panels go in one undo step.
