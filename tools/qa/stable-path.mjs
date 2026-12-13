// A path without its `[part]` names (`stablePath`, src/qa/engine/probe.ts): what a baseline key hashes, so naming an element (`data-part`) leaves it as it was. Pure.

export const stablePath = (path) => path.replace(/(?<=[A-Za-z0-9_\]])\[[A-Za-z0-9_.-]+\](?=:nth-child)/g, "");
