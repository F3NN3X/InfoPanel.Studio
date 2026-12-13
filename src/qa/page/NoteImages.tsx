import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { getImage } from "@/qa/capture/images";
import type { NoteExtras } from "@/qa/engine/notes-file";

/** A stored picture, by its name, read through the image store (the page's header goes with the request, so it is no plain `<img src>`). */
export function StoredImage({ hash, alt, className }: { hash: string; alt: string; className?: string }) {
  const [src, setSrc] = useState("");
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let url = "";
    let on = true;
    setLost(false);
    getImage(hash)
      .then((png) => on && setSrc((url = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" })))))
      .catch(() => on && setLost(true));
    return () => {
      on = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [hash]);
  if (lost) return <span className="text-nano text-ui-3">{alt}: the image is no longer in the store</span>;
  return src ? <img src={src} alt={alt} className={className ?? "max-h-24 max-w-full rounded-ui-sm border border-ui-subtle"} /> : <span aria-hidden className="inline-block h-12 w-16 rounded-ui-sm border border-ui-subtle" />;
}

/** A note's reference images as thumbnails; with `onRemove`, each has a button that takes it off the note. */
export function ReferenceImages({ hashes, onRemove }: { hashes: readonly string[]; onRemove?: (hash: string) => void }) {
  if (!hashes.length) return null;
  return (
    <ul data-qa2-note-images="" aria-label="Reference images" className="flex flex-wrap gap-1.5">
      {hashes.map((hash, i) => (
        <li key={hash} data-qa2-note-image={hash.slice(0, 8)} className="relative">
          <StoredImage hash={hash} alt={`Reference image ${i + 1}`} className="max-h-16 max-w-28 rounded-ui-sm border border-ui-subtle" />
          {onRemove && (
            <button type="button" data-qa2-note-image-remove="" aria-label={`Remove reference image ${i + 1}`} onClick={() => onRemove(hash)} className="absolute -right-1.5 -top-1.5 grid h-4 w-4 place-items-center rounded-full border border-ui-strong bg-ui-raised text-ui-2 hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-ui-accent">
              <X aria-hidden className="h-3 w-3" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * What a saved note holds besides its text, under its card: the element it is anchored to (its part, box in the frame, source), what is
 * drawn on the frame and the picture taken of it (or that no image was taken), and its reference images.
 */
export function NoteDetail({ note }: { note: NoteExtras }) {
  const { anchor, markup, images, before } = note;
  const drawn = [...(markup?.boxes?.length ? ["a box"] : []), ...(markup?.arrows?.length ? ["an arrow"] : [])].join(" and ");
  if (!anchor && !markup && !images?.length) return null;
  return (
    <span data-qa2-note-detail="" className="flex flex-col gap-1 px-2 pb-1.5 text-micro text-ui-2">
      {anchor && (
        <span data-qa2-note-anchor={anchor.part} className="flex flex-col gap-0.5">
          <span className="break-all font-ui-mono text-ui-1">{anchor.part}</span>
          <span className="font-ui-mono text-nano text-ui-3">{`box ${anchor.box.map(pct).join(" ")} of the frame${anchor.src ? ` · ${anchor.src}` : ""}`}</span>
          <span className="break-all font-ui-mono text-nano text-ui-3">{Object.entries(anchor.styles).map(([k, v]) => `${k} ${v}`).join(" · ")}</span>
        </span>
      )}
      {markup && (
        <span data-qa2-note-markup="" className="flex flex-col gap-1">
          <span>{`Drawn on the frame: ${drawn}.${before ? "" : " No image was taken."}`}</span>
          {before && <StoredImage hash={before.hash} alt={`The frame with the markup drawn on it (${before.path})`} className="max-h-28 max-w-full self-start rounded-ui-sm border border-ui-subtle" />}
        </span>
      )}
      {images && <ReferenceImages hashes={images} />}
    </span>
  );
}
