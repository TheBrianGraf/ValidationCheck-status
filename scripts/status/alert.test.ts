// npx tsx --test scripts/status/alert.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, describeRun } from "./alert";
import { checksInLastDay } from "./build-page";

const URL = "https://example.test/run";
const run = (failing: string[]) => ({ at: 0, checks: ["api", "email", "ip"].map((id) => ({ id, ok: !failing.includes(id), status: failing.includes(id) ? 503 : 200, ms: 10, ...(failing.includes(id) ? { error: "HTTP 503" } : {}) })) });

test("an outage opens one alert, updates it when it changes, and closes it on recovery", () => {
  assert.deepEqual(decide(describeRun(run([]), URL), null, "owner"), { type: "none" });

  const first = decide(describeRun(run(["email"]), URL), null, "owner");
  assert.equal(first.type, "open");
  if (first.type !== "open") return;
  assert.equal(first.title, "ValidationCheck check failed: Email validation");
  assert.match(first.body, /^@owner /);
  assert.match(first.body, /HTTP 503/);

  const open = { number: 7, body: first.body };
  assert.deepEqual(decide(describeRun(run(["email"]), URL), open, "owner"), { type: "none" });
  assert.equal(decide(describeRun(run(["email", "ip"]), URL), open, "owner").type, "comment");
  assert.equal(decide(describeRun(run([]), URL), open, "owner").type, "close");
});

test("a monitor that cannot run its checks alerts", () => {
  const action = decide(describeRun(null, URL), null, "owner");
  assert.equal(action.type === "open" && action.title, "ValidationCheck monitor could not run its checks");
});

test("a simulated failure says so", () => {
  const action = decide(describeRun(run(["api"]), URL), null, "owner", true);
  assert.ok(action.type === "open" && action.title.startsWith("[TEST] ") && action.body.includes("simulated failure"));
});

test("the page counts the checks that actually ran in the last 24 hours", () => {
  const hour = 3_600_000;
  const at = (h: number) => ({ t: h * hour, c: {} });
  assert.equal(checksInLastDay({ recent: [at(0), at(10), at(20), at(30)], daily: {} }, 30 * hour), 3);
});
