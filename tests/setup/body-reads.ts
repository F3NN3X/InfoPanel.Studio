/**
 * A `Response`'s body or a `Blob` is read in real time, under `vi.useFakeTimers()` too. A test that moves the fake clock while one is being read
 * moves it past whatever the app does next (a retry is only timed when the read before it has ended), and one that flushes a few ticks
 * looks before the answer is there: both pass on a fast machine only. `bodyReads` knows the reads that are out, so both can wait for them.
 * A module takes as long as its file to load; what has come of one is waited for with `until`.
 */
import { afterEach, beforeEach, vi } from "vitest";

// taken before a test can put the fake one in its place
const real = setImmediate;
const tick = () => new Promise<void>((done) => real(done));

type Read = Response | Blob;
type Reads = Record<string, (this: Read) => Promise<unknown>>;
/** Has `heard` told of every read as it starts; gives what puts the reads back. */
function listen(heard: (reading: Promise<unknown>, of: Read) => void): () => void {
  const had = [Response.prototype, Blob.prototype].flatMap((proto) => {
    const on = proto as unknown as Reads;
    return ["arrayBuffer", "blob", "json", "text"].filter((name) => name in on).map((name) => [on, name, on[name]] as const);
  });
  for (const [on, name, read] of had)
    on[name] = function (this: Read) {
      const reading = read.call(this);
      heard(reading, this);
      return reading;
    };
  return () => {
    for (const [on, name, read] of had) on[name] = read;
  };
}

/** How far the clock moves at once: a timer set during a step counts from the end of it, so this is the most it can be late by. */
const STEP_MS = 100;

/** The longest `pageReads` waits for bodies that don't end. */
const PAGE_WAIT_MS = 2000;
const later = setTimeout;

/**
 * For every file with a page (dom-setup.ts): its wait, once the file's tests are done, for the reads the page still has out. What follows
 * from one that ends later would find no `window`, and fail the run although every test passed.
 */
export function pageReads(most = PAGE_WAIT_MS): () => Promise<void> {
  const out = new Set<Promise<unknown>>();
  listen((reading) => {
    out.add(reading);
    const ended = () => void out.delete(reading);
    reading.then(ended, ended);
  });
  return async () => {
    let late = false;
    const limit = new Promise<void>((done) => later(() => ((late = true), done()), most));
    for (;;) {
      await tick();
      if (!out.size || late) return;
      await Promise.race([Promise.allSettled([...out]), limit]);
    }
  };
}

interface BodyReads {
  /** Waits until every read that has started has ended, with what follows from it: the next request, its body, and so on. */
  settled: () => Promise<void>;
  /** Moves the fake clock by `ms` in small steps, `settled` before the first and after each. */
  advance: (ms: number) => Promise<void>;
  /** Marks an answer whose body the test ends on the fake clock: its read is waited for only once `ended` says so, as it can't end while the clock stands. */
  onClock: (res: Response, ended: () => boolean) => Response;
  /** Waits until `seen` says so, however long that takes: for what follows from an `import()`. It ends with the test, which fails by its own time limit. */
  until: (seen: () => boolean) => Promise<void>;
}

/** Call it once in a file, outside the tests. `within` runs each wait: `act` for a test that renders, so that what React does next is waited for too. */
export function bodyReads(within: (wait: () => Promise<boolean>) => Promise<boolean> = (wait) => wait()): BodyReads {
  const out = new Map<Promise<unknown>, Read>();
  const clocked = new WeakMap<Read, () => boolean>();
  let restore = () => {};
  let over = false;
  beforeEach(() => {
    out.clear();
    over = false;
    restore = listen((reading, of) => {
      out.set(reading, of);
      const ended = () => void out.delete(reading);
      reading.then(ended, ended);
    });
  });
  /** One round: whether there was a read to wait for. */
  const wait = async () => {
    let waited = false;
    for (;;) {
      // everything that hangs on a promise that has been kept is done by then
      await tick();
      const reading = [...out].flatMap(([read, res]) => (clocked.get(res)?.() === false ? [] : [read]));
      if (!reading.length) return waited;
      waited = true;
      await Promise.allSettled(reading);
    }
  };
  const settled = async () => {
    // React starts its effects when `act` ends, and they may ask for more
    while (await within(wait));
  };
  // a test that has seen enough can leave reads out: they would end in the next one, or after the file
  afterEach(async () => {
    over = true;
    await settled();
    restore();
  });
  return {
    settled,
    advance: async (ms) => {
      await settled();
      for (let left = ms; left > 0; left -= STEP_MS) {
        await within(async () => (vi.advanceTimersByTime(Math.min(STEP_MS, left)), false));
        await settled();
      }
    },
    onClock: (res, ended) => (clocked.set(res, ended), res),
    until: async (seen) => {
      while (!seen() && !over) await within(async () => (await tick(), false));
    },
  };
}
