/**
 * A pack's motion while it runs (motion-runtime.ts, motion-list.ts): its boot staggers the cards in, and a glitch, a scramble, a flicker,
 * a sweep, a tear or a list row's slide runs now and then, each shifting what it draws while it runs (tools/qa/overflow.mjs waits the same).
 * A file of its own without imports: the browser specs read it too.
 */
export const MOTION_RUNNING = "[data-mo-boot], [data-mo-boot-line], [data-mo-glitch], [data-mo-on], [data-mo-mark], [data-mo-flicker], [data-mo-sweep], [data-mo-torn], [data-mo-row-in], [data-mo-row-move], [data-mo-row-hi]";
