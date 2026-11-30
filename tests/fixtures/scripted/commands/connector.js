// Answers `watch` with the place it was asked about, and how many asks it has had (a view that asks once gets 1).
let asks = 0;
connector.onCommand("watch", (args) => {
  asks += 1;
  return { place: String(args.place || ""), asks };
});
connector.emit({ ready: true });
