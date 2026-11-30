/// <reference path="./infopanel.d.ts" />
// An example of a widget that reads your own server (docs/publishing-packages.md): the app's server asks Proxmox's
// /api2/json/nodes with the connection's API token every 10 s, and this script gets only the answer, as ctx.sources.nodes.

var pct = function (v, max) { return max > 0 ? Math.round((v / max) * 100) : 0; };
var tone = function (p) { return p >= 90 ? "crit" : p >= 75 ? "warn" : undefined; };

widget.define({
  init: function () { return { nodes: [], error: "", at: "" }; },
  update: function (state, data, ctx) {
    var r = ctx.sources.nodes;
    if (!r) return state;
    if (!r.ok) return { nodes: state.nodes, error: r.error || "no answer", at: state.at };
    var list = (r.json && r.json.data) || [];
    list.sort(function (a, b) { return String(a.node).localeCompare(String(b.node)); });
    return { nodes: list, error: "", at: r.at || "" };
  },
  view: function (state, ctx) {
    if (!state.nodes.length) {
      return h("text", { muted: true }, state.error ? "Proxmox: " + state.error : "Pick a connection in the inspector's Content tab.");
    }
    var memory = ctx.settings.showMemory !== false;
    var up = state.nodes.filter(function (n) { return n.status === "online"; }).length;
    return {
      title: "Proxmox",
      compact: { label: "Nodes up", value: up + "/" + state.nodes.length },
      body: h(
        "box",
        { dir: "col", gap: 6 },
        state.nodes.map(function (n) {
          var cpu = Math.round((n.cpu || 0) * 100);
          var mem = pct(n.mem || 0, n.maxmem || 0);
          return h(
            "box",
            { dir: "col", gap: 2 },
            h("box", { dir: "row", justify: "between" }, h("text", { bold: true }, String(n.node)), h("text", { size: "sm", tone: n.status === "online" ? "ok" : "crit" }, String(n.status || "?"))),
            h("bar", { value: cpu, max: 100, tone: tone(cpu) }),
            memory ? h("bar", { value: mem, max: 100, tone: tone(mem) }) : null,
            h("text", { size: "xs", muted: true }, "CPU " + cpu + "%" + (memory ? " · memory " + mem + "%" : ""))
          );
        })
      )
    };
  }
});
