// Each registered pack Look's T1 colours as flat `#rrggbb` (its first mode): the screen and page colour tokens a Look sets
// (`lookThemeTokens`, src/lib/theme.ts), so the theme card, panels and the app's own chrome on the screen follow the Look. Filled by
// `register` (user-packs.ts). No imports: src/lib/theme.ts reads it, and the Node tools (tools/looks/generate.mjs) load that file bare.
export const lookColours: Record<string, Record<string, string>> = {};
