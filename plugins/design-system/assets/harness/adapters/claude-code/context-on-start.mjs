// SessionStart: before the agent writes anything, it is told what the gates
// do, where the rules are, and which primitives draw each interactive element,
// read from the code now (design-system/gates.json, `primitives`), so it uses
// them instead of learning of them from a catch. Claude Code adds the hook's
// plain stdout to the agent's context; the person does not see it as a message.
// A malformed config says nothing here: the gates that check will say why.

import { readGates, sessionContext } from "../../../design-system/harness/gates.mjs";
import { context, hookInput } from "./hook-io.mjs";

hookInput();
let gates;
try {
  gates = readGates();
} catch {
  context(undefined);
}
context(sessionContext(gates));
