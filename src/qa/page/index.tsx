import { useEffect, useState } from "react";
import { SCENE } from "./design/host";
import { loadFixtures } from "./design/loaded";
import { EmbedView } from "./EmbedView";
import { QaLayout } from "./QaLayout";
import { EMBED } from "./qa-env";
import { useQaPage } from "./use-qa-page";

/** The page; a scene named by `design=` waits for its fixtures to load first (`design/loaded.ts`), none: the page at once. */
export default function QaPage() {
  const [loaded, setLoaded] = useState(!SCENE);
  useEffect(() => void (SCENE && loadFixtures().then(() => setLoaded(true))), []);
  return loaded ? <QaPageBody /> : null;
}

function QaPageBody() {
  const q = useQaPage();
  return EMBED ? <EmbedView {...q} /> : <QaLayout {...q} />;
}
