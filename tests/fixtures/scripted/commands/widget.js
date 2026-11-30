// Asks once, in its first update (the settings), and never again: the answer must come without a second ask.
widget.define({
  init: () => ({ asked: false, heard: "waiting" }),
  update: (s, _data, ctx) => {
    if (s.asked) return s;
    widget.command("watch", { place: ctx.settings.place }, "watched");
    return { asked: true, heard: s.heard };
  },
  view: (s, ctx) =>
    h("html", {
      html: `<div data-first-commands="${s.heard}" data-zoom="${ctx.zoom}" data-screen="${ctx.screenW}x${ctx.screenH}" data-box="${Math.round(ctx.w)}x${Math.round(ctx.h)}">${s.heard}</div>`,
    }),
  on: {
    watched: (_s, e) => ({ asked: true, heard: e.error ? `error ${e.error}` : `${e.data.place} ${e.data.asks}` }),
  },
});
