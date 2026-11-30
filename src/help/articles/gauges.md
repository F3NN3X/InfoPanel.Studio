---
id: gauges
title: Gauges
icon: speed
related: [canvas, assets, library]
verified: 1.3.0-beta.33
---

Browse, edit and build gauges: vector gauges that need no frames, image sequences and SVG templates.

## The Gauges tab

Open **Widgets** in the sidebar and pick the **Gauges** tab (your own gauges are also in Library › Gauges, and opening one there brings you here). Widgets remembers the tab you used last. The header has the tab pair, **Widgets** and **Gauges**, each with a count; **⋯**, whose **Import a gauge…** opens the Import door (it takes `.gauge.json`, SVG and frames `.zip` files) and whose **Import a widget package…** is for widgets; and **New gauge**. `Ctrl+K` has an entry for each.

The tab has three parts:

- **Your gauges**, the ones saved in your library. The copies the app kept before it updated a gauge ("(before update)") are not cards: they are behind the **Older versions** link, which opens a short list. **Open** one in the editor, or **Duplicate as a new gauge** to get it back; nothing is overwritten. A gauge whose original is gone is listed too.
- **Start from a preset**: one row of presets, and **All N** for the rest.
- A line at the bottom, "N gauges and rings on your screens", with **View where they are**. It opens the list of every gauge and widget ring on every screen and page, each with **Edit gauge** (or **Open widget** for a ring).

Select a gauge to see its details on the right: the preview with play and a slider (or a live sensor), its name, what it is and where it is, and **Placed N times**. **Edit** (**Customize a copy** on a preset) is the main button, then **Add to canvas**. The **⋯** menu holds **Duplicate**, **Export** as `.gauge.json` (or `.gauge-frames.zip` for an image sequence; **Export & back up** has a gauge row too) and, on your own gauges, **Rename** and **Delete from library…**. **Preview with** picks a sensor to look at the gauge with; it is not saved.

## The editor

The header has **Back to Gauges** (the tab pair is not shown while the editor is open, and the editor stays open when you leave the page), the name, Undo and Redo and **Save to library**. The **⋯** menu holds **Save as new** (saves a copy named after the gauge), **Import a gauge** (the Import door, which saves the file with your gauges and opens it here), **Export** and **Discard draft**. **Change preset**, above the preview, offers the presets.

On the right, the selected part shows its main rows, and a fold named **Advanced** holds the rest for Shape, Ticks and Value text. **Range and zones** is a closed fold at the bottom, the same under every part: the range the gauge reads (Min, Max, Unit, Decimals), whether the preview labels its ends, the sensor to preview with, and the colour zones, with a link to the alert rule that sets them. A part that is not added says what it draws in a tip, and **Add part** in its header turns it on.

Vector gauges are built from these parts:

| Part | Options |
|---|---|
| Shape | Arc, Bar, Liquid (Round, Rect, Diamond, Hex), Grid, SVG |
| Fill | Solid, Gradient, Zones or Thresholds; "Follow the theme" colors |
| Parts | Track, Needle, Marker, Ticks, Labels, Value text, Title, Background, Face, Rings, Pattern, Icon row, Center icon, Glow, Shadow, and Wave, Shine and Bubbles for liquid |

**Face** (arc only) is a disc inside the ring with a repeating pattern: Hex, Dots, Grid or Carbon, with its own color, opacity and cell size, and an optional disc color. It is drawn once under the arc, so the arc moving over it costs nothing extra.

## SVG templates

Use your own SVG, driven by the CSS variables `--value` (0 to 1) and `--percent` (0 to 100). Files can be up to 256 KB; scripts and links outside the file are removed.

## Image sequences

Preview at any value with a slider or play. Set **Frames per second**, **Recolor** by hue, saturation and brightness, or press **Convert to vector**. Frame tools: Reverse, Resample…, Duplicate, Replace… and Remove.

Right-click a gauge card for **Open in editor**, **Add to canvas**, **Duplicate** and **Export**. Your own gauges also get **Rename** and **Delete from library…**, and `Delete` on a selected card does the same. Built-in presets can't be renamed or deleted.
