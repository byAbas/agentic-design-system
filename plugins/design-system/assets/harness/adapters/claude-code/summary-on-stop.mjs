// Stop: when the agent finishes a turn, the gates decide whether it may.
//
// - A file this session changed that the gates caught and that still fails
//   holds the turn: Claude Code keeps the agent working, with the files and
//   their rules as the reason (`decision: "block"`). The agent fixes them, or
//   says why one stays. The core checks each again first, so a fix counts.
// - It holds a turn once, never twice in a row: when Claude Code says the
//   agent is already continuing because of a Stop hook (`stop_hook_active`),
//   the turn ends, so a file the agent cannot fix never traps it.
// - Otherwise the person is told what the gates caught in the turn: how many
//   times, how many files were fixed, and which are still open. With nothing
//   caught the hook says nothing.
//
// `"turnEnd": "report"` in design-system/gates.json keeps the 0.16 behaviour:
// it only tells, and the commit gate holds the file meanwhile.

import { readGates, summarize, turnEndReason } from "../../../design-system/harness/gates.mjs";
import { caller, hold, hookInput, note } from "./hook-io.mjs";

const input = hookInput();
const gates = readGates();
const who = caller(input);
const reason = input.stop_hook_active === true ? undefined : turnEndReason(gates, who);
if (reason) hold(reason);
else note(summarize(gates, who));
