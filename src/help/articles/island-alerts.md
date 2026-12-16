---
id: island-alerts
title: Dynamic Island and alerts
icon: notifications
related: [widget-settings, studio]
verified: 1.3.0-beta.36
---

A small pill at the top of the kiosk that shows the time, and expands to show alerts and notices.

## Dynamic Island

Open **Alerts & Island** in the sidebar, choose the **Island** tab and turn on **Show the island on this screen**. Pick the screen the island is for at the top. The tab has these groups:

| Section | Holds |
|---|---|
| Layout | Style (Pill or Notch), Edge, Size (S, M or L), Reserve space |
| When idle | **Show**: Time, Time and date, Time and values, Line or Hidden; the values to show |
| Notices | Page name, Layout updated, Plugin back, On air (OBS), Calendar countdown (with **Count down from**), Coding agents; a link to **Settings › Connections** |
| Look | The island looks (Frosted pill, Light pill, Match theme and more: one press sets the shape, color, opacity, border, shadow and weight for this screen), then Placement (Overlay, or Part of the widget style, which wears the screen's widget surface, edge and accent), Color (Match widgets, Black, Match theme or Custom), Border, Shadow, a Font link to **Theme › Text** (under a theme pack the island, alerts and toasts take the pack's font unless the island has a font of its own), a Clock format link to **Settings › Dashboard › Clock & date**, and Animation (Lively, Smooth or Off) |
| Alerts on the island | Group notices |
| Advanced (closed) | Scale, Offset from edge, Rotate every, Opacity (for overlays), Weight, Collapse alerts after |

The ⓘ beside a row says what it does. **Show the island on this screen** is the saved setting; the **Dynamic Island** switch in **Live** hides or shows it for now only.

The preview beside them switches between **Idle**, **Alert** and **Notice**. **Alerts that show here** lists the rules that reach this island. **Widgets sent to the island** lists the widgets that raise their own alerts, each with **Open widget ↗**. Turn it on per widget under **Behavior › Send to island** (the ⓘ beside the heading says so).

## Alerts

Open **Alerts & Island** in the sidebar. The tabs are **Alerts**, **Island** and **History**. **Alerts** shows **Active now** (what is firing, with acknowledge and dismiss), each rule with its condition and style, an on/off toggle and, once it has fired, when it **Last fired**; a rule's **⋯** menu has **Duplicate** and **Delete**. **New rule** adds a **Blank sensor rule**, a **Blank notification rule** or a rule from **Presets**. The temperature presets are written in °C: on a °F sensor the new rule gets the converted limits (80 °C becomes 176 °F), the menu line shows the unit it will use, a sensor that reports no unit is read as °C, and a sensor in any other unit is not picked. A rule you already saved is never changed; edit its limits by hand. The open rule shows its name and severity, the sensor over the last five minutes (which fills in while the rule is open) and the condition. Three groups under it start closed, each with a one-line summary: **Timing** (**Clears below** or **Clears above**, **Only after it lasts**, **Wait before firing again**), and **Also do** (**Switch to page**, **Return when it clears**, **Highlight widget**; the screens the rule reaches stay in view above it). **How it shows** has **Auto**, **Island**, **Toast**, **Banner** and **Overlay**: **Auto** picks by severity and by screen (the island where there is one, a toast elsewhere, and a widget highlight when critical; the ⓘ beside the heading has the table). A group called **Override defaults** holds **Position**, **Size**, **Backdrop** and **Show for** for this rule alone; leave it closed and the rule follows **Defaults…**. **Send a test to displays** replaces what the rule is showing and is marked as a test on the screen and in History. A test that stays until acknowledged ends after 30 seconds. A screen shows one alert at a time and the others wait in the island, or behind the card with a count where there is no island; acknowledging the one showing moves on to the next, and each gets its full time. The **⋯** menu in the **Alerts** header has **Alerts on** (turns every rule on or off), **Mute for 1 h** and **Defaults…**, which opens the default style, position, size, **Show for**, **Dim the page behind** and quiet hours. While alerts are muted or off, a chip beside **⋯** says so. Press Ctrl K and type *mute* or *alerts on* for the same two switches. **History** lists the last 200 alerts with their value, how they showed and how they ended, by severity, with or without tests, and **Export CSV** saves them.

**Only after it lasts** counts from the first reading that meets the condition:

- A reading that can't be read in between (*N/A*, or an empty value) doesn't start the count again, and its time still counts. It never fires the alert by itself.
- When the connection to InfoPanel drops, the count for a reading starts again at the first reading after it is back, however short the drop was.
- When only the sensor goes away, such as a wireless mouse out of reach, its count starts again when it is back. The other sensors go on.
- An alert that is already showing stays through all of these, until a reading clears it.

A rule for a sensor that **stops reporting** counts from when InfoPanel says the sensor is gone. A dropped connection alone doesn't start that count. For a sensor that was already gone, the count goes on while the connection is down, and the alert can fire then.
