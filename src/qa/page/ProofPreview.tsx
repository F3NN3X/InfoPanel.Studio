import { useEffect, useState } from "react";
import { getImage } from "@/qa/capture/images";
import type { Proposal } from "./channel";

/** A stored picture of a frame after the fix, by its hash; read through the store (the page's header goes with it). */
function AfterImage({ hash, label }: { hash: string; label: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "";
    let on = true;
    getImage(hash)
      .then((png) => on && setSrc((url = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" })))))
      .catch(() => undefined);
    return () => {
      on = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [hash]);
  return src ? <img src={src} alt={`After: ${label}`} className="max-w-full rounded-ui-sm border border-ui-subtle" /> : null;
}

/**
 * What `qa_resolve` proved (4.6): the diff's one line (findings gone and new, what changed per part) and the picture of each frame after the
 * fix. The before is not a picture (the proof keeps the frames' state from before, not an image), so there is no slider here; or why there
 * is no proof.
 */
export function ProofPreview({ proof }: { proof: NonNullable<Proposal["proof"]> }) {
  if ("none" in proof) {
    return (
      <span data-qa2-proof-none="" className="text-micro text-ui-3">
        No proof: {proof.none}
      </span>
    );
  }
  return (
    <div data-qa2-proof="" className="flex flex-col gap-1">
      <p data-qa2-proof-line="" className="break-words font-ui-mono text-nano text-ui-2">
        {proof.diff.summary}
      </p>
      {proof.frames.map((f) =>
        f.hash ? (
          <figure key={f.frameKey} className="m-0 flex flex-col gap-0.5">
            <AfterImage hash={f.hash} label={f.frameKey} />
            <figcaption className="font-ui-mono text-nano text-ui-3">{f.frameKey}</figcaption>
          </figure>
        ) : (
          <span key={f.frameKey} className="font-ui-mono text-nano text-ui-3">
            {f.frameKey}: {f.none ?? "no picture"}
          </span>
        )
      )}
    </div>
  );
}
