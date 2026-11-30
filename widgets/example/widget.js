// The example package (widgets/example): a scripted widget. It runs in the app's sandbox (a QuickJS guest), sees only the readings
// its manifest's `reads` name, and draws with the app's own kit, so every theme applies to it. See infopanel.d.ts for the API.
/// <reference path="./infopanel.d.ts" />

var HISTORY = 60;

function gpuId(data) {
  for (var key in data) {
    if (key.indexOf("libre.") === 0 && key.slice(-9) === "_gpu_core") {
      return key.slice(6, -9);
    }
  }
  return null;
}

function toUnit(c, units) {
  return units === "f" ? c * 1.8 + 32 : c;
}

widget.define({
  init: function (settings) {
    return { id: null, core: NaN, hotspot: NaN, memory: NaN, hist: [], units: settings.units || "c", clock: "" };
  },

  update: function (s, data, ctx) {
    var id = s.id || gpuId(data);
    if (!id) return s;
    var n = function (k) {
      return parseFloat(data["libre." + id + "_" + k]);
    };
    var core = n("gpu_core");
    var hist = s.hist.concat([core]);
    if (hist.length > HISTORY) hist = hist.slice(hist.length - HISTORY);
    return { id: id, core: core, hotspot: n("gpu_hot_spot"), memory: n("gpu_memory_junction"), hist: hist, units: s.units, clock: s.clock };
  },

  // A clock in the corner: a tick once a second.
  every: 1000,
  tick: function (s, ctx) {
    var d = new Date(ctx.now);
    var pad = function (v) {
      return (v < 10 ? "0" : "") + v;
    };
    return { id: s.id, core: s.core, hotspot: s.hotspot, memory: s.memory, hist: s.hist, units: s.units, clock: pad(d.getHours()) + ":" + pad(d.getMinutes()) };
  },

  on: {
    // A named handler: the markup's data-on-click="reset" calls it.
    reset: function (s) {
      return { id: s.id, core: s.core, hotspot: s.hotspot, memory: s.memory, hist: [], units: s.units, clock: s.clock };
    },
  },

  view: function (s, ctx) {
    if (!s.id) return h("text", { muted: true }, "Waiting for a GPU…");
    var warn = Number(ctx.settings.warnAt) || 80;
    var tone = s.core >= warn + 10 ? "crit" : s.core >= warn ? "warn" : "ok";
    var unit = s.units === "f" ? "°F" : "°C";
    var f = function (c) {
      return isFinite(c) ? toUnit(c, s.units).toFixed(0) : "–";
    };
    var compact = { label: "GPU", value: f(s.core), unit: unit, sub: "hot spot " + f(s.hotspot) + unit, hist: s.hist, min: 20, max: 100, tone: tone };
    if (ctx.size === "xs" || ctx.size === "sm") {
      return { title: "GPU", compact: compact, body: h("box", { dir: "row", gap: 12, align: "center" }, h("ring", { value: s.core, tone: tone }, h("text", { size: "lg", bold: true }, f(s.core))), h("spark", { values: s.hist, min: 20, max: 100 })) };
    }
    // A small arc gauge on the canvas: palette 0 is the accent, 4 the track, 5 warn, 6 crit (the widget's own Look).
    var share = Math.max(0, Math.min(1, (s.core - 20) / 80));
    var gauge = [
      { op: "arc", x: 50, y: 50, r: 40, start: Math.PI * 0.75, end: Math.PI * 2.25, stroke: 4, width: 8 },
      { op: "arc", x: 50, y: 50, r: 40, start: Math.PI * 0.75, end: Math.PI * (0.75 + 1.5 * share), stroke: tone === "crit" ? 6 : tone === "warn" ? 5 : 0, width: 8 },
    ];
    return {
      title: "GPU · " + s.clock,
      compact: compact,
      body: h(
        "box",
        { gap: 10, grow: true },
        h(
          "box",
          { dir: "row", gap: 16, align: "center" },
          h("metric", { value: f(s.core), unit: unit, label: "Core", scale: "lg", tone: tone }),
          h("grid", { cols: 2, gap: 10 }, h("stat", { label: "Hot spot", value: f(s.hotspot), unit: unit }), h("stat", { label: "Memory", value: f(s.memory), unit: unit })),
          h("box", { grow: true, align: "end" }, h("canvas", { w: 100, h: 100, commands: gauge }))
        ),
        h("spark", { values: s.hist, min: 20, max: 100, fill: true }),
        h(
          "box",
          { dir: "row", gap: 8, align: "center", justify: "between" },
          h("select", {
            style: "segmented",
            value: s.units,
            options: [{ value: "c", label: "°C" }, { value: "f", label: "°F" }],
            // A function handler: it gets the state and the control's value, and returns the new state.
            onChange: function (st, ev) {
              return { id: st.id, core: st.core, hotspot: st.hotspot, memory: st.memory, hist: st.hist, units: ev.value, clock: st.clock };
            },
          }),
          h("html", {
            html: '<span class="note' + (tone === "ok" ? "" : " hot") + '">Trend of <b>' + s.hist.length + "</b> readings · <button data-on-click=\"reset\">clear</button></span>",
          })
        )
      ),
    };
  },
});
