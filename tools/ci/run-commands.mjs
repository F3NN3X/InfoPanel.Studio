#!/usr/bin/env node
// CI: runs the browser commands an e2e job was given (a JSON array in $COMMANDS), each one even when an
// earlier one failed, and exits 1 if any did. Without $COMMANDS (the release): the whole e2e and one-editor suites.
// $SHARD ("i/n", a matrix job's part): the e2e specs split n ways, this job's i-th: a duration-weighted partition
// (tools/ci/e2e-shards.mjs, tools/ci/e2e-weights.json) passed as `--test-list`, or Playwright's own `--shard` when that cannot be
// computed or the command names specs of its own. The other commands (one-editor, overflow) run in the part the partition gave them.
// Node built-ins only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { planShard } from "./e2e-shards.mjs";

export const DEFAULT_COMMANDS = ["npm run test:e2e", "npm run test:one-editor"];

/** The commands in `text` (a JSON array of strings), or the defaults when it is empty. */
export function parseCommands(text) {
  if (!text?.trim()) return DEFAULT_COMMANDS;
  const commands = JSON.parse(text);
  if (!Array.isArray(commands) || commands.some((command) => typeof command !== "string")) throw new Error("COMMANDS must be a JSON array of strings");
  return commands;
}

const E2E = /^(npm run test:e2e|npx playwright test --project=e2e)(\s|$)/;
/** The e2e spec commands the partition can drive: no specs, filters or flags of their own. */
const WHOLE_E2E = /^(npm run test:e2e|npx playwright test --project=e2e)$/;
/** The commands that are not e2e specs: the ones the partition places (one-editor, overflow). */
export const extraCommandsOf = (commands) => commands.filter((command) => !E2E.test(command));

/**
 * `commands` for part `shard` ("i/n") of a split run. Without `partition`: the e2e spec commands with Playwright's --shard, the
 * rest in part 1 only. With `partition` (`{ testList: file or null, extraShard(command): 1-based part }`): a whole-suite e2e
 * command gets `--test-list` (none when this part has no test), the rest run in the part the partition gave them; an e2e command
 * with arguments of its own keeps --shard.
 */
export function shardCommands(commands, shard, partition = null) {
  if (!shard) return commands;
  const m = /^(\d+)\/(\d+)$/.exec(shard);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) throw new Error(`SHARD must be i/n, got ${shard}`);
  return commands.flatMap((command) => {
    if (!E2E.test(command)) return (partition ? partition.extraShard(command) === Number(m[1]) : m[1] === "1") ? [command] : [];
    if (partition && WHOLE_E2E.test(command)) return partition.testList ? [`${command}${command.startsWith("npm run") ? " --" : ""} --test-list ${partition.testList}`] : [];
    return [command.startsWith("npm run") ? `${command} -- --shard=${shard}` : `${command} --shard=${shard}`];
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const failed = [];
  const commands = parseCommands(process.env.COMMANDS);
  let partition = null;
  if (process.env.SHARD && commands.some((command) => WHOLE_E2E.test(command))) {
    try {
      partition = planShard({ shard: process.env.SHARD, extraCommands: extraCommandsOf(commands), out: ".cache/e2e-shard.txt" });
      console.log(`e2e partition: ${partition.tests} test(s) in this part, modelled loads ${partition.shards.map((s) => s.load.toFixed(0)).join(" / ")}`);
    } catch (error) {
      console.log(`e2e partition unavailable (${error.message.split("\n")[0]}): Playwright's --shard`);
    }
  }
  for (const command of shardCommands(commands, process.env.SHARD, partition)) {
    console.log(`\n== ${command.length > 160 ? `${command.slice(0, 159)}…` : command}`);
    if (spawnSync(command, { shell: true, stdio: "inherit" }).status !== 0) failed.push(command);
  }
  if (failed.length) console.error(`\n${failed.length} command(s) failed:\n${failed.map((command) => `  ${command.slice(0, 160)}`).join("\n")}`);
  process.exit(failed.length ? 1 : 0);
}
