import { createContext, type RefObject } from "react";

/** What the stage's zoom offers the tool rail: the zoom the canvas is drawn at, and a step in or out. */
export interface ZoomHandle {
  zoom: number;
  step: (by: 1 | -1) => void;
}

/** The ref the canvas's zoom (`StageZoom`) fills and the stage's tools (the Zoom tool, Measure) read. */
export const ZoomHandleContext = createContext<RefObject<ZoomHandle | null> | null>(null);
