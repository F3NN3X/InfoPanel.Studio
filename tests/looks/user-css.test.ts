// The user-CSS grammar (L94): what it accepts is listed, so every case here is an attempt to get something else past it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Declaration, parseCss, writeRules } from "@/looks/css-syntax";
import { lintPackCss, scopePackCss } from "@/looks/pack-css";
import { userCssIssues } from "@/looks/user-css";

const PART = '[data-part="num"]';
const passes = (css: string) => expect(userCssIssues(css), css).toEqual([]);
const refused = (css: string) => expect(userCssIssues(css).length, css).toBeGreaterThan(0);

describe("what the grammar accepts", () => {
  it.each([
    `${PART} { color: #fff; }`,
    `${PART} { color: #ffffffcc; }`,
    `${PART} { color: rgb(255, 0, 0); }`,
    `${PART} { color: rgb(255 0 0 / 80%); }`,
    `${PART} { color: rgba(255, 0, 0, 0.75); opacity: 0.8; }`,
    `${PART}, [data-part="label"] { color: #000; text-shadow: 0 1px 2px #0003; }`,
    `[data-part="header"] [data-part="label"] { color: #000; }`,
    `[data-part="header"] > [data-part="label"] { color: #000; }`,
    `[data-part="header"]>[data-part="label"] { color: #000; }`,
    `[data-part="chip"] { background: #123; border-color: rgb(1, 2, 3); box-shadow: inset 0 1px 0 #fff; }`,
    `[data-part="ring"] { stroke: #fff; stroke-width: 2; fill: #000; }`,
    `/* a comment */ ${PART} { /* inside */ color: /* here */ #fff; }`,
    `${PART} { --pack-a: #fff; color: var(--pack-a); }`,
    `${PART} { --pack-a: var(--pack-b); --pack-b: rgb(0, 0, 0); color: var(--pack-a); }`,
    `[data-part="label"] { color: var(--pack-a); } ${PART} { --pack-a: #fff; }`,
    `${PART} { color: color-mix(in srgb, #fff, #000); }`,
  ])("%s", (css) => {
    passes(css);
    // and the loader, which reads the same file, mounts what it accepted
    expect(lintPackCss(css)).toEqual([]);
    expect(scopePackCss("mine", css)).toContain('@scope ([data-look="mine"])');
  });
});

describe("selectors: the slot allow-list and nothing else", () => {
  it.each([
    ["everything", `* { color: #fff; }`],
    ["a type", `div { color: #fff; }`],
    ["a class", `.card { color: #fff; }`],
    ["an id", `#card { color: #fff; }`],
    ["the page", `html { color: #fff; }`],
    ["the root", `:root { color: #fff; }`],
    ["the pack's own element, its overlay among them", `:scope { background: #000; }`],
    ["a part that is not a slot", `[data-part="nope"] { color: #fff; }`],
    ["another attribute", `[data-mat="x"] { color: #fff; }`],
    ["an attribute with no value", `[data-part] { color: #fff; }`],
    ["an unquoted value", `[data-part=num] { color: #fff; }`],
    ["a substring operator", `[data-part*="num"] { color: #fff; }`],
    ["a prefix operator", `[data-part^="n"] { color: #fff; }`],
    ["a case flag", `[data-part="num" i] { color: #fff; }`],
    ["an uppercase attribute", `[DATA-PART="num"] { color: #fff; }`],
    [":has", `${PART}:has(*) { color: #fff; }`],
    [":has as a whole", `:has([data-part="num"]) { color: #fff; }`],
    [":not", `:not([data-part="num"]) { color: #fff; }`],
    [":is", `:is([data-part="num"], *) { color: #fff; }`],
    [":where", `:where(*) { color: #fff; }`],
    ["a state", `${PART}:hover { color: #fff; }`],
    ["a pseudo-element other than ::before and ::after", `${PART}::marker { color: #000; }`],
    ["the old pseudo-element spelling", `${PART}:after { background: #000; }`],
    ["a sibling combinator", `${PART} + [data-part="label"] { color: #fff; }`],
    ["a general sibling combinator", `${PART} ~ [data-part="label"] { color: #fff; }`],
    ["a column combinator", `${PART} || [data-part="label"] { color: #fff; }`],
    ["a compound of two", `${PART}[data-part="label"] { color: #fff; }`],
    ["a dangling combinator", `${PART} > { color: #fff; }`],
    ["nothing", `{ color: #fff; }`],
    ["a list hiding a bad selector at the end", `${PART}, * { color: #fff; }`],
    ["a list hiding a bad selector at the start", `html, ${PART} { color: #fff; }`],
    ["a list hiding a bad selector in the middle", `${PART}, :has(a), [data-part="label"] { color: #fff; }`],
    ["a list with an empty place", `${PART}, { color: #fff; }`],
    ["an escaped attribute", String.raw`[data\2d part="num"] { color: #fff; }`],
    ["an escaped everything", String.raw`\2a { color: #fff; }`],
  ])("%s", (_name, css) => refused(css));
});

describe("colours: hex, rgb() or a var(--pack-*) that resolves here", () => {
  it.each([
    ["a name", `${PART} { color: red; }`],
    ["transparent", `${PART} { color: transparent; }`],
    ["currentcolor", `${PART} { color: currentcolor; }`],
    ["inherit", `${PART} { color: inherit; }`],
    ["hsl", `${PART} { color: hsl(0 0% 100%); }`],
    ["oklch", `${PART} { color: oklch(1 0 0); }`],
    ["color()", `${PART} { color: color(srgb 1 1 1); }`],
    ["color-mix in a space it does not read", `${PART} { color: color-mix(in hwb, #fff, #000); }`],
    ["color-mix over a var", `${PART} { --pack-a: #fff; color: color-mix(in srgb, var(--pack-a) 1%, transparent); }`],
    ["light-dark", `${PART} { color: light-dark(#fff, #000); }`],
    ["five hex digits", `${PART} { color: #12345; }`],
    ["seven hex digits", `${PART} { color: #1234567; }`],
    ["letters past f", `${PART} { color: #ggg; }`],
    ["rgb of a var", `${PART} { --pack-a: #fff; color: rgb(var(--pack-a)); }`],
    ["rgb from a colour", `${PART} { color: rgb(from #fff r g b); }`],
    ["rgb of calc", `${PART} { color: rgb(calc(1 + 1), 0, 0); }`],
    ["rgb with a length in it", `${PART} { color: rgb(1px, 2, 3, 0.5); }`],
    ["rgb out of range", `${PART} { color: rgb(300, 0, 0); }`],
    ["rgb of too few", `${PART} { color: rgb(1, 2); }`],
    ["rgb of too many", `${PART} { color: rgb(1, 2, 3, 0.5, 1); }`],
    ["a transparent hex", `${PART} { color: #fff0; }`],
    ["a transparent rgb", `${PART} { fill: rgb(0 0 0 / 0); }`],
    ["two colours", `${PART} { color: #fff #000; }`],
    ["important", `${PART} { color: #fff !important; }`],
  ])("%s", (_name, css) => refused(css));

  it.each([
    ["a var of the app", `${PART} { color: var(--w-track); }`],
    ["an undefined var", `${PART} { color: var(--pack-none); }`],
    ["a var with a fallback", `${PART} { --pack-a: #fff; color: var(--pack-a, transparent); }`],
    ["a var with an empty fallback", `${PART} { --pack-a: #fff; color: var(--pack-a,); }`],
    ["a var in a var", `${PART} { --pack-a: #fff; color: var(var(--pack-a)); }`],
    ["a var of the chrome's own", `${PART} { --pack-chrome-fill: #fff; color: var(--pack-chrome-fill); }`],
    ["setting the chrome's own", `${PART} { --pack-chrome-ink: #000; }`],
    ["another custom name", `${PART} { --wp-pad: #fff; }`],
    ["a custom property that is not a colour or a length", `${PART} { --pack-a: 1em; }`],
    ["a custom property holding a function", `${PART} { --pack-a: url(x.png); }`],
    ["a custom property with no value", `${PART} { --pack-a: ; color: var(--pack-a); }`],
    ["a loop of one", `${PART} { --pack-a: var(--pack-a); color: var(--pack-a); }`],
    ["a loop of two", `${PART} { --pack-a: var(--pack-b); --pack-b: var(--pack-a); color: var(--pack-a); }`],
    ["a loop never used", `${PART} { --pack-a: var(--pack-b); --pack-b: var(--pack-a); }`],
    ["a chain ending nowhere", `${PART} { --pack-a: var(--pack-b); color: var(--pack-a); }`],
    ["a var that resolves to transparent ink", `${PART} { --pack-a: #0000; color: var(--pack-a); }`],
    ["a var defined twice, once transparent", `${PART} { --pack-a: #fff; } [data-part="label"] { --pack-a: #0000; } [data-part="unit"] { color: var(--pack-a); }`],
    ["a var in a length", `${PART} { --pack-a: #fff; opacity: var(--pack-a); }`],
    ["var() case tricks with an unknown name", `${PART} { --pack-a: #fff; color: VAR(--PACK-A); }`],
  ])("%s", (_name, css) => refused(css));
});

describe("properties and values: a short list, each its own shape", () => {
  it.each([
    ["layout", `${PART} { width: 1px; }`],
    ["display", `${PART} { display: none; }`],
    ["visibility", `${PART} { visibility: hidden; }`],
    ["a filter", `${PART} { filter: opacity(0); }`],
    ["a blend", `${PART} { mix-blend-mode: multiply; }`],
    ["a text fill", `${PART} { -webkit-text-fill-color: #fff; }`],
    ["a clip", `${PART} { -webkit-background-clip: text; }`],
    ["an animation", `${PART} { animation: spin 1s; }`],
    ["a transition of everything", `${PART} { transition: all 1s; }`],
    ["a font from a function", `${PART} { font-family: var(--pack-f); }`],
    ["a picture on a part", `${PART} { background-image: url(assets/a.png); }`],
    ["a gradient", `${PART} { background: linear-gradient(#000, #fff); }`],
    ["opacity under the floor", `${PART} { opacity: 0.49; }`],
    ["opacity as a percentage", `${PART} { opacity: 90%; }`],
    ["opacity over one", `${PART} { opacity: 2; }`],
    ["a thin stroke", `${PART} { stroke-width: 0.1; }`],
    ["a wide stroke", `${PART} { stroke-width: 9; }`],
    ["a background on a mark", `[data-part="bar"] { background: #000; }`],
    ["a border on a mark", `[data-part="ring"] { border-color: #000; }`],
    ["a shadow on a mark", `[data-part="range"] { box-shadow: 0 0 2px #000; }`],
    ["a mark hiding in a list", `[data-part="header"], [data-part="meter"] { background: #000; }`],
    ["a shadow spread", `[data-part="chip"] { box-shadow: 0 0 0 16px #000; }`],
    ["a long shadow offset", `[data-part="chip"] { box-shadow: 5px 0 #000; }`],
    ["a wide shadow blur", `[data-part="chip"] { box-shadow: 0 0 13px #000; }`],
    ["a shadow list", `${PART} { text-shadow: 0 0 1px #000, 0 0 1px #000; }`],
    ["an inset text shadow", `${PART} { text-shadow: inset 0 0 1px #000; }`],
    ["a shadow in em", `${PART} { text-shadow: 1em 0 #000; }`],
    ["a shadow with no colour", `${PART} { text-shadow: 0 1px; }`],
  ])("%s", (_name, css) => refused(css));

  it("a property name on Object's prototype is no property", () => {
    refused(`${PART} { constructor: #fff; }`);
    refused(`${PART} { toString: 1; }`);
  });
});

describe("at-rules, urls and syntax: refused, each spelling", () => {
  it.each([
    ["@keyframes not named pack-*", `@keyframes x { from { color: #fff; } } ${PART} { animation: x 2s; }`],
    ["@keyframes with a prefix", `@-webkit-keyframes pack-x { from { color: #fff; } }`],
    ["@import", `@import "x.css";`],
    ["@import with a url", `@import url(x.css);`],
    ["@layer as a block", `@layer a { ${PART} { color: #fff; } }`],
    ["@layer as a statement", `@layer a; ${PART} { color: #fff; }`],
    ["@media", `@media screen { ${PART} { color: #fff; } }`],
    ["@supports", `@supports (color: red) { ${PART} { color: #fff; } }`],
    ["@font-face", `@font-face { font-family: pack-x; src: url(a.woff2); }`],
    ["@container", `@container (width > 1px) { ${PART} { color: #fff; } }`],
    ["@scope", `@scope (html) { * { color: #fff; } }`],
    ["@property", `@property --pack-a { syntax: "*"; inherits: true; }`],
    ["@charset", `@charset "utf-8"; ${PART} { color: #fff; }`],
    ["a url", `${PART} { background: url(assets/a.png); }`],
    ["a quoted url", `${PART} { background: url("assets/a.png"); }`],
    ["a remote url", `${PART} { background: url(https://x.test/a.png); }`],
    ["image-set", `[data-part="chip"] { background: image-set("a.png" 1x); }`],
    ["an escaped url", String.raw`${PART} { background: \75 rl(x.png); }`],
    ["a nested rule", `${PART} { [data-part="label"] { color: #fff; } }`],
    ["a nesting selector", `${PART} { & { color: #fff; } }`],
    ["an escaped property", String.raw`${PART} { dis\70lay: none; }`],
    ["an escaped value", String.raw`${PART} { color: \23 fff; }`],
    ["a comment splitting a property", `${PART} { col/**/or: #fff; }`],
    ["a comment splitting a colour", `${PART} { color: #ff/**/ff; }`],
    ["a comment that never closes", `${PART} { color: #fff; } /* `],
    ["an html comment", `<!-- ${PART} { color: #fff; } -->`],
    ["an unterminated block", `${PART} { color: #fff;`],
    ["a stray closer", `${PART} { color: #fff; } }`],
    ["a stylesheet of nothing", ""],
    ["a stylesheet of comments", "/* nothing */"],
    ["a rule with no declaration", `${PART} { }`],
    ["a byte-order mark", `﻿${PART} { color: #fff; }`],
    ["a NUL", `${PART} { color: #fff\0; }`],
  ])("%s", (_name, css) => refused(css));
});

describe("a crafted file cannot make the reader slow", () => {
  const chain = (steps: number) => {
    const both = (i: number) => `--pack-a${i}: var(--pack-a${i + 1}); --pack-a${i}: var(--pack-a${i + 1});`;
    return `${PART} { ${Array.from({ length: steps }, (_, i) => both(i)).join(" ")} --pack-a${steps}: #fff; color: var(--pack-a0); }`;
  };

  it("walks a chain of doubled definitions once", () => {
    const start = performance.now();
    passes(chain(40));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("refuses a long chain ending in an undefined var, fast", () => {
    const css = `${PART} { ${Array.from({ length: 1900 }, (_, i) => `--pack-a${i}: var(--pack-a${i + 1});`).join(" ")} color: var(--pack-a0); }`;
    const start = performance.now();
    expect(userCssIssues(css).join()).toContain("is not defined in this file");
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("refuses doubled definitions ending in an undefined var, fast", () => {
    const both = (i: number) => `--pack-a${i}: var(--pack-a${i + 1}); --pack-a${i}: var(--pack-a${i + 1});`;
    const css = `${PART} { ${Array.from({ length: 40 }, (_, i) => both(i)).join(" ")} color: var(--pack-a0); }`;
    const start = performance.now();
    expect(userCssIssues(css).join()).toContain("is not defined in this file");
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("refuses more definitions of one property than the cap", () => {
    const many = Array.from({ length: 9 }, () => "--pack-a: #fff;").join(" ");
    expect(userCssIssues(`${PART} { ${many} color: var(--pack-a); }`).join()).toContain("defined 9 times");
  });

  it("refuses more declarations than the cap", () => {
    const many = Array.from({ length: 2001 }, () => "color: #fff;").join(" ");
    expect(userCssIssues(`${PART} { ${many} }`).join()).toContain("2001 declarations");
  });

  it("counts a keyframe's declarations toward the cap", () => {
    const many = Array.from({ length: 2001 }, () => "opacity: 1;").join(" ");
    expect(userCssIssues(`@keyframes pack-a { to { ${many} } } ${PART} { animation: pack-a 2s; }`).join()).toContain("2002 declarations");
  });
});

// Phase 2 (gate 0 §6 and its decisions): each row of the values table, passing and refused in the grammar.
const CARD = '[data-part="card"]';
const PSEUDO = '[data-part="num"]::before';

describe("the Phase 2 values in the grammar", () => {
  it.each([
    ["clip-path", [`${CARD} { clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%); }`, `[data-part="label"]::after { clip-path: inset(2px round 4px); }`], [`${PART} { clip-path: inset(2px); }`, `${CARD} { clip-path: circle(50%); }`, `${CARD} { clip-path: path("M0 0"); }`]],
    ["mask-image", [`${PART} { mask-image: linear-gradient(#000, transparent); }`, `${CARD} { --pack-a: #000; -webkit-mask-image: radial-gradient(circle, var(--pack-a), transparent); }`, `${PSEUDO} { mask-image: url(assets/m.svg); }`, `${CARD} { mask-image: url(assets/m.svg); }`, `${PART} { -webkit-mask-image: url("assets/m.svg"); }`], [`${CARD} { mask-image: url(https://x.test/m.svg); }`, `${CARD} { mask-image: url(assets/m.svg?x); }`, `${CARD} { mask-image: url(assets/m.svg), url(assets/n.svg); }`, `[data-part="ring"] { mask-image: url(assets/m.svg); }`, `${PART} { mask-image: linear-gradient(red, #000); }`, `${PART} { mask-image: element(#x); }`, `${PART} { mask-image: linear-gradient(var(--w-nope), #000); }`]],
    ["mask-size, -repeat, -position", [`${PART} { mask-size: 100% 8px; mask-repeat: no-repeat; -webkit-mask-position: center; }`], [`${PART} { mask-size: 5000px; }`, `${PART} { mask-position: 1vh; }`]],
    ["mask", [`${CARD} { mask: linear-gradient(#000, transparent) center / 100% 50% no-repeat; }`, `${CARD} { mask: url(assets/m.svg); }`, `${PART} { -webkit-mask: url(assets/m.svg) center / contain no-repeat; }`], [`${CARD} { mask: linear-gradient(#000, #000) alpha; }`, `${CARD} { mask: url(assets/m.svg) alpha; }`, `[data-part="bar"] { mask: url(assets/m.svg); }`]],
    ["mask-composite, mask-mode", [], [`${CARD} { mask-composite: add; }`, `${PSEUDO} { mask-mode: luminance; }`]],
    ["transform", [`${PSEUDO} { transform: translateY(-100%) rotate(45deg); }`], [`${CARD} { transform: rotate(1deg); }`, `${PSEUDO} { transform: perspective(10px); }`, `${PSEUDO} { transform: rotate3d(1, 0, 0, 10deg); }`]],
    ["translate, rotate, scale", [`${PSEUDO} { translate: 4px; rotate: 10deg; scale: 0.9; }`], [`${PART} { scale: 1; }`, `${PSEUDO} { scale: 1.2; }`]],
    ["transform-origin", [`${PSEUDO} { transform-origin: right bottom; }`], [`${CARD} { transform-origin: 0 0; }`]],
    ["content", [`${PSEUDO} { content: "// "; }`, `${PSEUDO} { content: attr(data-pack-x); }`, `${PSEUDO} { content: counter(pack-n); }`], [`${PART} { content: ""; }`, `${PSEUDO} { content: attr(data-part); }`, `${PSEUDO} { content: url(assets/a.svg); }`, `${PSEUDO} { content: "a" counter(pack-n); }`]],
    ["inset, top, right, bottom, left, width, height", [`${PSEUDO} { content: ""; inset: 0; width: 12px; height: calc(100% - 4px); left: auto; }`], [`${CARD} { height: 10px; }`, `${PSEUDO} { top: -2px; }`, `${PSEUDO} { width: 1rem; }`]],
    ["border-radius", [`${CARD} { border-radius: 8px; }`, `${PSEUDO} { border-top-right-radius: 50%; }`], [`${CARD} { border-radius: 65px; }`, `${PART} { border-radius: 65px; }`]],
    ["border-image-source", [`${CARD} { border-image-source: linear-gradient(#0ff, transparent); }`, `${PSEUDO} { border-image-source: url(assets/edge.svg); }`], [`${CARD} { border-image-source: conic-gradient(#000, #fff); }`, `${PART} { border-image-source: linear-gradient(#000, #fff); }`, `${CARD} { border-image-source: url(https://x.test/a.svg); }`]],
    ["border-image-width, -outset, -slice, -repeat", [`${CARD} { border-image-width: 1px; border-image-outset: 0; border-image-slice: 1 10%; border-image-repeat: round stretch; }`], [`${CARD} { border-image-outset: 2px; }`, `${CARD} { border-image-slice: 1 fill; }`, `${CARD} { border-image-width: 9px; }`, `${CARD} { border-image-repeat: tile; }`]],
    ["outline-offset", [`${PART} { outline-offset: -2px; }`], [`${PART} { outline-offset: 12px; }`]],
    ["letter-spacing, text-transform, font-variant-numeric", [`${PART} { letter-spacing: 0.06em; text-transform: uppercase; font-variant-numeric: tabular-nums; }`, `${PSEUDO} { letter-spacing: 1px; }`], [`${PART} { letter-spacing: 0.3em; }`, `${PART} { text-transform: lowercase; }`, `${PART} { font-variant-numeric: ordinal; }`, `${PART} { transition: letter-spacing 1s; }`, `@keyframes pack-k { to { letter-spacing: 0.1em; } } ${PART} { animation: pack-k 2s; }`]],
    ["background gradients and files", [`${CARD} { background: linear-gradient(90deg, #000 0%, rgb(0 0 0 / 50%) 100%); }`, `${PSEUDO} { background-image: repeating-linear-gradient(to bottom, #fff1 0 1px, transparent 1px 3px); }`, `${CARD} { background-image: url("assets/bg.png"); }`], [`${PART} { background: linear-gradient(#000, #fff); }`, `${CARD} { background: conic-gradient(#000, #fff); }`, `${PART} { background-image: url(assets/bg.png); }`, `${CARD} { background-image: url(assets/bg.png?x); }`, `${PART} { background-image: linear-gradient(#000, #fff), url(assets/bg.png); }`]],
    ["color-mix", [`${PART} { color: color-mix(in oklch, #fff 80%, #000); }`, `${CARD} { --pack-a: #0ff; background-color: color-mix(in srgb, var(--pack-a) 20%, transparent); }`, `${PART} { --pack-m: color-mix(in hsl, #fff, #000); color: var(--pack-m); }`], [`${PART} { color: color-mix(in srgb, #fff, transparent); }`, `${PART} { color: color-mix(in lab, #fff, #000); }`, `${PART} { color: color-mix(in srgb, var(--other), #000); }`, `${PART} { color: color-mix(in srgb, color-mix(in srgb, #fff, #000), #000); }`, `${PART} { color: color-mix(in srgb, #fff 120%, #000); }`]],
    ["transition", [`${PART} { transition: color 200ms ease-in-out, opacity 1s; }`, `${CARD} { transition-property: box-shadow; transition-duration: 2s; }`], [`${PSEUDO} { transition: width 1s; }`, `${PART} { transition: color 2.5s; }`, `${PART} { transition-delay: -1s; }`, `${PART} { transition: --pack-a 1s; }`]],
    ["border", [`${PSEUDO} { border: 1px dashed #0ff; }`, `${CARD} { border: solid #0ff; }`, `${PART} { border: dashed; }`, `${CARD} { border: rgb(1, 2, 3) double; }`, `${CARD} { --pack-e: #0ff; border: dotted var(--pack-e); }`, `${CARD} { border-style: solid dotted; }`, `${PART} { border-style: none; }`], [`${CARD} { border: 1px solid #0ff; }`, `[data-part="ring"]::before { border: 1px solid #0ff; }`, `${PSEUDO} { border: 1px solid red; }`, `${PSEUDO} { border: 6px solid #0ff; }`, `${CARD} { border: 0 solid; }`, `${CARD} { border: thin solid #0ff; }`, `${CARD} { border: medium solid; }`, `${CARD} { border: calc(1px + 1px) solid; }`, `${CARD} { border: solid red; }`, `${CARD} { border: solid dashed; }`, `${CARD} { border: #0ff; }`, `${PSEUDO} { border: solid #0ff; }`, `${CARD} { border-width: 1px; }`, `${CARD} { border-style: groove; }`, `${CARD} { --pack-w: 2px; border: solid var(--pack-w); }`, `[data-part="ring"] { border: solid #0ff; }`, `[data-part="bar"] { border-style: solid; }`]],
    ["border-image shorthand", [`${CARD} { border-image: linear-gradient(#0ff, transparent) 1; }`, `${PSEUDO} { border-image: url(assets/e.svg) 30 / 2px round; }`, `${CARD} { --pack-e: #0ff; border-image: linear-gradient(var(--pack-e), #000) 1 / 1 / 0 stretch; }`, `${CARD} { border-image: round 10% 20% / 1 linear-gradient(#000, #fff); }`], [`${PART} { border-image: linear-gradient(#000, #fff) 1; }`, `${CARD} { border-image: linear-gradient(#000, #fff) 1 fill; }`, `${CARD} { border-image: linear-gradient(red, #fff) 1; }`, `${CARD} { border-image: linear-gradient(#000, #fff) 1 / 9px; }`, `${CARD} { border-image: linear-gradient(#000, #fff) 1 / 1 / 1px; }`, `${CARD} { border-image: url(https://x.test/a.svg) 1; }`, `${CARD} { border-image: url(assets/a.svg?x) 1; }`, `${CARD} { border-image: conic-gradient(#000, #fff) 1; }`, `${CARD} { border-image: url(assets/a.svg) 1 tile; }`, `${CARD} { border-image: url(assets/a.svg) -1; }`, `${CARD} { border-image: url(assets/a.svg) 1 / 2 / 0 / 0; }`, `${CARD} { --pack-w: 2px; border-image: linear-gradient(var(--pack-w), #fff) 1; }`]],
    ["length custom properties", [`${CARD} { --pack-cut: 12px; clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%, var(--pack-cut) 100%); }`, `${PSEUDO} { --pack-w: 40%; content: ""; width: var(--pack-w); }`, `${CARD} { --pack-s: 30%; background: linear-gradient(#000 var(--pack-s), #fff); }`, `${CARD} { --pack-z: 0; --pack-z: 4px; border-radius: var(--pack-z); }`, `${CARD} { --pack-b: 2px; border-image-width: var(--pack-b); }`, `${CARD} { --pack-m: 8px; -webkit-mask-size: var(--pack-m) 100%; } ${PART} { --pack-m: 4px; }`, `@keyframes pack-k { to { --pack-w: 2px; } } ${CARD} { --pack-w: 4px; border-radius: var(--pack-w); }`], [`${PART} { --pack-a: 1px; --pack-a: #fff; }`, `${PART} { --pack-a: #fff; } ${CARD} { --pack-a: 1px; }`, `${PART} { --pack-a: 1em; }`, `${PART} { --pack-a: calc(1px + 2px); }`, `${PART} { --pack-a: 1px 2px; }`, `${PART} { --pack-a: 5vh; }`, `${PART} { --pack-a: -; }`, `${PART} { --pack-chrome-w: 1px; }`, `${CARD} { clip-path: polygon(0 0, 100% 0, var(--pack-none) 100%); }`, `${CARD} { --pack-w: 99px; border-radius: var(--pack-w); }`, `${CARD} { --pack-w: 2px; --pack-w: 99px; border-radius: var(--pack-w); }`, `${CARD} { --pack-w: 9px; border-image-width: var(--pack-w); }`, `${PART} { --pack-w: 2px; color: var(--pack-w); }`, `${PART} { --pack-w: 2px; opacity: var(--pack-w); }`, `${PART} { --pack-w: 2px; border-color: var(--pack-w); }`, `${CARD} { --pack-w: 2px; background: linear-gradient(var(--pack-w), #fff); }`, `${CARD} { --pack-w: 2px; clip-path: polygon(0 0, 100% 0, var(--pack-w, 1px) 100%); }`, `${CARD} { --pack-c: #fff; clip-path: inset(var(--pack-c)); }`, `${CARD} { --pack-a: var(--pack-w); --pack-w: 2px; border-radius: var(--pack-a); }`]],
    ["@keyframes pack-*", [`@keyframes pack-scan { from { transform: translateY(0); } to { transform: translateY(100%); } } ${PSEUDO} { content: ""; animation: pack-scan 4s linear infinite; }`, `@keyframes pack-glow { from { opacity: 0.6; } to { opacity: 1; } } ${CARD} { animation: pack-glow 2s infinite alternate; }`], [`@keyframes pack-scan { to { transform: translateY(100%); } } ${CARD} { animation: pack-scan 4s; }`, `@keyframes pack-x { to { content: "a"; } } ${PSEUDO} { animation: pack-x 2s; }`, `@keyframes pack-x { to { animation: pack-y 1s; } } ${PSEUDO} { animation: pack-x 2s; }`, `@keyframes pack-x { to { width: 4px; } } ${PSEUDO} { animation: pack-x 2s; } ${CARD} { animation: pack-x 2s; }`, `@keyframes pack-x { to { clip-path: inset(2px); } } ${PART} { animation: pack-x 2s; }`]],
    ["animation", [`@keyframes pack-glow { to { opacity: 0.8; } } ${CARD} { animation-name: pack-glow; animation-duration: 2s; animation-iteration-count: 3; }`], [`@keyframes pack-glow { to { opacity: 0.8; } } ${CARD} { animation: pack-glow 0.5s infinite; }`, `${CARD} { animation: spin 2s; }`, `@keyframes pack-glow { to { opacity: 0.8; } } ${CARD} { animation: pack-glow 2s var(--pack-t); }`]],
  ])("%s", (_row, passing, refusals) => {
    for (const css of passing) passes(css);
    for (const css of refusals) refused(css);
  });

  it("keeps the var() in the mounted CSS: the lengths it stands for are only checked", () => {
    const css = `${CARD} { --pack-cut: 12px; clip-path: polygon(0 0, 100% 0, var(--pack-cut) 100%); }`;
    passes(css);
    expect(scopePackCss("mine", css, { user: true })).toContain("var(--pack-cut)");
  });

  it("refuses a value whose length vars take more than 64 combinations of definitions", () => {
    const defs = (name: string) => Array.from({ length: 9 }, (_, i) => `--pack-${name}: ${i + 1}px;`).join(" ");
    passes(`${CARD} { ${defs("a")} border-radius: var(--pack-a); }`);
    refused(`${CARD} { ${defs("a")} ${defs("b")} clip-path: polygon(0 0, var(--pack-a) var(--pack-b), 100% 100%); }`);
  });

  it("a pseudo-element is a slot selector followed directly by ::before or ::after", () => {
    passes(`[data-part="header"] > [data-part="label"]::after { content: "x"; }`);
    passes(`${PSEUDO}, [data-part="unit"]::after { content: ""; }`);
    for (const selector of [`${PSEUDO}:hover`, `${PSEUDO} [data-part="label"]`, '[data-part="num"]::BEFORE', '[data-part="num"] ::before', '[data-part="num"]::first-line', `${PSEUDO}, ${PART}`]) refused(`${selector} { content: ""; }`);
  });

  it("a pack never writes the box the mount pins, on a pseudo-element or anywhere", () => {
    for (const decl of ["position: absolute", "pointer-events: auto", "z-index: 1"]) {
      refused(`${PSEUDO} { ${decl}; }`);
      refused(`${CARD} { ${decl}; }`);
    }
  });

  it("refuses a string the server would not sign: @, < or \\ inside it", () => {
    for (const s of ['"@"', '"a<b"', '"\\\\"', '"\\40"']) refused(`${PSEUDO} { content: ${s}; }`);
    passes(`${PSEUDO} { content: "// 01"; }`);
  });

  it("never masks a mark, only the card, text slots and pseudo-elements", () => {
    const mask = "mask-image: linear-gradient(#000, #0000)";
    for (const slot of ["ring", "bar", "spark", "icon"]) refused(`[data-part="${slot}"] { ${mask}; }`);
    passes(`${CARD} { ${mask}; }`);
    passes(`[data-part="ring"]::after { content: ""; ${mask}; }`);
    for (const slot of ["ring", "bar", "spark", "icon"]) refused(`[data-part="${slot}"] { mask-image: url(assets/m.svg); }`);
    passes(`${CARD} { mask-image: url(assets/m.svg); }`);
    passes(`[data-part="ring"]::after { content: ""; mask-image: url(assets/m.svg); }`);
  });
});

describe("the CyberSpec sample (MIT) through both gates", () => {
  const sample = readFileSync(new URL("../fixtures/looks/cyberspec-phase2-sample.css", import.meta.url), "utf8");
  /** Each declaration of the sample on its own, in its own rule, with the custom properties it names defined beside it. */
  const one = (css: string) => {
    const rules = parseCss(css, []);
    const custom = new Map(rules.flatMap((r) => (r.declarations ?? []).filter((d) => d.name.startsWith("--")).map((d) => [d.name, d] as const)));
    return rules.flatMap((r) =>
      (r.declarations ?? []).map((d) => {
        const named = d.value.filter((t) => t.t === "ident" && custom.has(t.v) && t.v !== d.name).map((t) => custom.get(t.v) as Declaration);
        return writeRules([{ prelude: r.prelude, declarations: [...named, d] }]);
      })
    );
  };
  const failing = (lint: (css: string) => string[], css: string) => one(css).filter((rule) => lint(rule).length > 0);

  it("passes the built-in lint whole: all 40 declarations, the border-image shorthand and the length var among them", () => {
    expect(one(sample)).toHaveLength(40);
    expect(failing(lintPackCss, sample)).toEqual([]);
    expect(lintPackCss(sample)).toEqual([]);
  });

  it("passes the grammar on the card whole: all 40 declarations", () => {
    const onCard = sample.replace(/\.sample-[\w-]+/g, CARD);
    expect(failing(userCssIssues, onCard)).toEqual([]);
  });
});

describe("what the built-in packs do, a user pack may too", () => {
  it.each([
    ["type for every element", `* { font-family: pack-x, Rajdhani, system-ui, sans-serif; }`],
    ["type inside a part", `[data-part="header"], [data-part="header"] * { font-family: pack-x-display, "Kode Mono", monospace; }`],
    ["a part's own font", `[data-part="num"], [data-part="mono"] { font-family: pack-x-mono, "JetBrains Mono", ui-monospace, monospace; font-variant-numeric: tabular-nums; }`],
    ["a glow mixed from the value's own colour", `[data-part="num"] { color: #5EF6FF; text-shadow: 0 0 10px color-mix(in srgb, currentColor 35%, transparent); }`],
    ["a cut, square chip with an inner line", `[data-part="chip"] { border-radius: 0; clip-path: polygon(0 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%); box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 55%, transparent); }`],
    ["a hatch under a bar, in the theme's accent", `[data-part="bar"] { background-image: repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in srgb, var(--w-accent) 30%, transparent) 5px 6px); }`],
    ["square tabs, bars and lamps", `[data-part="tab"], [data-part="bar"], [data-part="status"] { border-radius: 0; }`],
    ["the ink inside a part", `[data-part="chip"] * { color: #F4A21C; }`],
    ["type for the pack's root and everything in it", `:scope, * { font-family: pack-x-mono, ui-monospace, monospace; }`],
    ["a part named with its element", `span[data-part="status"] { animation: pack-lamp 1.8s ease-in-out infinite; } @keyframes pack-lamp { 50% { opacity: 0.5; } }`],
  ])("%s", (_name, css) => passes(css));

  it.each([
    ["anything but type on every element", `* { color: #fff; }`],
    ["ink for the pack's root", `:scope { color: #fff; }`],
    ["a box inside a part", `[data-part="card"] * { background: #000; }`],
    ["a clip on a mark", `[data-part="ring"] { clip-path: inset(50%); }`],
    ["a picture on a part", `[data-part="bar"] { background-image: url(assets/a.png); }`],
    ["a font that loads", `[data-part="num"] { font-family: url(assets/f.woff2); }`],
    ["an unknown theme colour", `[data-part="num"] { text-shadow: 0 0 2px color-mix(in srgb, var(--w-nope) 30%, transparent); }`],
    ["a bare currentColor shadow", `[data-part="num"] { text-shadow: 0 0 2px currentColor; }`],
  ])("still refuses %s", (_name, css) => refused(css));
});

describe("the built-in packs' stylesheets", () => {
  it.each(readdirSync("tests/fixtures/packs/sample").filter((id) => existsSync(`tests/fixtures/packs/sample/${id}/pack.css`)))("%s passes the user grammar, so a copy of it can be a package", (id) => {
    expect(userCssIssues(readFileSync(`tests/fixtures/packs/sample/${id}/pack.css`, "utf8"))).toEqual([]);
  });
});

describe("a card's own paint: layered backgrounds and stacked shadows", () => {
  it.each([
    ["Holo's corner brackets over a fill", `[data-part="card"] { background: ${["top left", "top right", "bottom left", "bottom right"].flatMap((at) => [`linear-gradient(#4FD8FF,#4FD8FF) ${at}/16px 1.5px no-repeat`, `linear-gradient(#4FD8FF,#4FD8FF) ${at}/1.5px 16px no-repeat`]).join(", ")}, rgba(2,10,18,.82); }`],
    ["an edge ring and an inner glow pulled in", `[data-part="card"] { box-shadow: inset 0 0 0 1px rgba(243,230,0,.7), inset 0 0 12px -8px rgba(243,230,0,.5); }`],
    ["a grain over a fill", `[data-part="card"] { background: radial-gradient(rgba(42,37,35,.06) 1px, transparent 1.2px) 0 0/10px 10px, #F3EDDD; }`],
    ["a pseudo-element's two layers", `[data-part="card"]::after { content: ""; background-image: linear-gradient(#000, #fff), url(assets/bg.png); }`],
  ])("%s", (_name, css) => passes(css));
  it.each([
    ["eleven layers", `[data-part="card"] { background: ${Array.from({ length: 11 }, () => "linear-gradient(#000, #fff)").join(", ")}; }`],
    ["layers on a part", `[data-part="num"] { background-image: linear-gradient(#000, #fff), linear-gradient(#fff, #000); }`],
    ["five shadows", `[data-part="card"] { box-shadow: ${Array.from({ length: 5 }, () => "inset 0 0 0 1px #000").join(", ")}; }`],
    ["a layer with a stray word", `[data-part="card"] { background: linear-gradient(#000, #fff) top sideways, #000; }`],
  ])("still refuses %s", (_name, css) => refused(css));
});
