---
id: sensors
title: Sensors and the Data API
icon: sensors
related: [widgets, problems, panel-widgets]
verified: 1.3.0-beta.34
---

Where every number on your dashboard comes from.

Studio reads its readings from a data source: **InfoPanel** or **Rust Panel**. Either one collects readings from LibreHardwareMonitor, HWiNFO and plugins (Spotify, weather, Steam, Bluetooth and more) and publishes them on its **Data API**: InfoPanel by default on port `3921`, Rust Panel on port `39210`. Both serve the same Data API, with the same sensor names, so a layout works with either. The studio and kiosk read from there.

The setup's **Data checks** step tests this link one piece at a time. The sections below cover what its fixes ask for.

## Installing InfoPanel

InfoPanel is a separate app, and Studio needs a version of it that has the Data API.

1. Install InfoPanel with the Data API.
2. Start **InfoPanel** once so it creates its data folder, `%LOCALAPPDATA%\InfoPanel`.
3. In InfoPanel, open **Settings**. Under **Data API**, turn on **Enable Data API**. InfoPanel starts it at once and saves the setting.
4. To have readings every time you sign in, turn on **Run on startup** in the same **Settings** page.

InfoPanel asks to run as administrator, so Windows asks for permission when it starts, including when the setup's **Start InfoPanel** button starts it.

## Updating InfoPanel

If the setup says your InfoPanel doesn't have the Data API yet, its settings.xml has no Data API switch. Install a version of InfoPanel that has the Data API over the one you have: your profiles and settings are kept. Start InfoPanel again and turn on **Enable Data API** in its **Settings**.

InfoPanel only writes a setting to settings.xml when a setting changes. If your InfoPanel already has the Data API but you've never changed a setting, turning on **Enable Data API** once is enough for the setup to find it.

## Rust Panel

Rust Panel is a separate tray app that shows your Studio screens in borderless windows and serves the same Data API as InfoPanel, at `http://127.0.0.1:39210` by default. Use one or the other: Studio reads whichever answers.

The setup finds it on its own: it asks the address you set, then InfoPanel's and Rust Panel's default addresses, and checks the app that answered. You can also pick **Rust Panel** as the **Data source** in the setup's **Data checks**. For Rust Panel, Studio reads its settings from `%LOCALAPPDATA%\RustPanel\config.toml`:

```toml
[api]
enabled = true
address = "127.0.0.1"
port = 39210
```

1. Start **Rust Panel** and check that rust-panel.exe runs (it sits in the tray).
2. In config.toml, under `[api]`, keep `enabled = true`. Leave the address and port unless another app uses that port.
3. Changed config.toml? Restart Rust Panel so it reads it, then choose **Check again**.

Rust Panel has no InfoPanel data folder, so **Installed in InfoPanel** in the import isn't offered with it. To bring an InfoPanel profile over, export it from InfoPanel as a `.infopanel` file and import that.

## A Data API on another PC

The studio can read InfoPanel or Rust Panel on another PC on your network. In the setup's **Data checks**, choose **Another PC** and type that PC's address, such as `http://192.168.1.40:3921`. Studio can't look at InfoPanel on another PC, so it skips the first four checks and asks the Data API directly.

On the PC that runs InfoPanel:

1. Open InfoPanel's **Settings**. Under **Data API**, turn **Enable Data API** off: InfoPanel lets you change the address and port only while it's off.
2. Set **Listen IP** to that PC's network address instead of `127.0.0.1`, then turn **Enable Data API** on again.
3. Allow InfoPanel through the firewall: **Windows Security** › **Firewall & network protection** › **Allow an app through firewall**, then tick **InfoPanel** for **Private** networks.
4. Run `ipconfig` there and use its IPv4 address with the port, `3921` unless you changed it.

## How widgets find sensors

Each widget claims sensor keys by prefix: System reads the CPU and RAM sensors, Network reads the ethernet sensors, and so on. Anything no widget claims appears in **Other sensors**.

## Picking a sensor

Sensor fields open a picker with live values. Type to search the data points by key, name or reference; every word has to match. Use the arrow keys and Enter to pick, then **Done**. **Open data explorer** jumps to Data sources.

## HWiNFO sensors

When HWiNFO is running, its sensors are grouped by device in every list: "CPU [#0]: ...", "S.M.A.R.T.: ...", "GPU [#0]: ...". The grouping needs an InfoPanel build whose Data API lists HWiNFO's devices; with an older build the HWiNFO sensors still appear, in one flat list. Sensor templates and the Drives element look in HWiNFO for readings LibreHardwareMonitor does not have, such as the GPU hot spot and the memory clock. The hardware widgets (CPU, GPU, memory, drives, network) read HWiNFO's sensors when LibreHardwareMonitor isn't running, so either one fills them.

## The Data view

**Data sources** on the sidebar lists every source on the left, each with its point count and a dot for its health, and **Filters** in the header narrows the list: source health, a **Type** (All, Numbers, Text, Images, Lists, Links), **Hide empty** and **Only in use**. A badge on the button counts the filters that are on. The table groups the points by source and device; a group's arrow folds it. Each row has the sensor and its key, **Now**, **Unit**, a chart of the **Last 60 s** (for text, when it last changed; for an image, the picture) and **Used in**: the screens that use the point, and **Alert** when a rule watches it. The search in the header looks in keys, names and values.

Select a point for its detail: the value, a chart of the last minute with its lowest, average and highest value, its key and the address that streams just that value, and what uses it. **Use in a widget…** binds the point to a widget or adds a new one, and **Create alert** opens Alerts. The charts fill while the page is open and stop while it is hidden; the Data API keeps no history of its own. A display name applies to every screen, and is the name of the source the point comes from.

The **⋯** menu in the header holds the Data API's tools: copy the push URL, **Endpoints…**, the Data API index and **Clear pushed values**. It also makes a troubleshooting report to attach to a bug report: **Copy troubleshooting report** or **Save troubleshooting report…**. It says which app, InfoPanel and Windows versions you have, whether the Data API answers, which sensor each widget reading uses, how many screens and widgets of each kind you have, and lists the hardware readings with their values. It leaves out names, IP addresses, folders, plugin entries (now playing, calendar and the like), text values and network adapter readings.

## Changing the Data API address

In the studio, open the status card at the bottom of the sidebar, go to its **Data API** section and set the address there, or use the **Connection** card on the **Data** page. Pick a preset, **InfoPanel (3921)** or **Rust Panel (39210)**, or **Custom** to type a host and port. **Answered by** shows which app answered and, for Rust Panel, its version. Press **Test connection** to check it. Only use Custom if your data source runs on another PC or port.

:::warn
If every widget shows dashes, the Data API is unreachable. Check that your data source is running and its Data API is on (InfoPanel: **Enable Data API** in its **Settings**; Rust Panel: `enabled = true` under `[api]` in config.toml), or run the setup's data checks again (Settings › General › **Run setup**). See [Common problems](problems).
:::
