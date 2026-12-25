// Alerts the repository owner when a synthetic check fails. Used by .github/workflows/status.yml:
//
//   GITHUB_TOKEN=… npx tsx scripts/status/alert.ts <run.json>
//
// The alert is a GitHub issue that mentions and is assigned to the owner, so GitHub emails them.
// There is one open issue per outage: later runs comment only when the set of failing checks
// changes, and the first clean run comments and closes it. A missing or unreadable run.json means
// the monitor itself broke, which alerts too. SIMULATE_FAILURE marks the issue as a test and keeps
// it apart from real ones.
import { readFileSync } from "node:fs";
import { COMPONENTS, type Check } from "./synthetic-check";

export interface Alert {
  /** The failing check ids, or "monitor" when the checks could not run. Empty when all is well. */
  failing: string[];
  title: string;
  body: string;
}

export interface OpenIssue {
  number: number;
  body: string;
}

export type Action =
  | { type: "none" }
  | { type: "open"; title: string; body: string }
  | { type: "comment"; issue: number; title: string; body: string }
  | { type: "close"; issue: number; body: string };

const marker = (failing: string[]) => `<!-- failing: ${failing.join(",")} -->`;
const inline = (s: string) => s.replace(/[`\r\n]/g, " ").slice(0, 200);

export function describeRun(run: { at: number; checks: Check[] } | null, runUrl: string): Alert {
  if (!run) {
    return { failing: ["monitor"], title: "ValidationCheck monitor could not run its checks", body: `The status monitor failed before it finished checking, so the state of production is unknown.\n\nLog: ${runUrl}` };
  }
  const failed = run.checks.filter((c) => !c.ok);
  const name = (id: string) => COMPONENTS.find((c) => c.id === id)?.name ?? id;
  return {
    failing: failed.map((c) => c.id).sort(),
    title: `ValidationCheck check failed: ${failed.map((c) => name(c.id)).join(", ")}`,
    body: `${failed.length} of ${run.checks.length} production checks failed at ${new Date(run.at).toUTCString()}.\n\n${failed.map((c) => `- **${name(c.id)}**: \`${inline(c.error ?? `HTTP ${c.status}`)}\` after ${c.ms} ms`).join("\n")}\n\nStatus page: https://status.validationcheck.net\nLog: ${runUrl}`,
  };
}

/** What to do about this run, given the open alert issue (if any). */
export function decide(alert: Alert, open: OpenIssue | null, owner: string, test = false): Action {
  if (!alert.failing.length) return open ? { type: "close", issue: open.number, body: "All checks passed on the latest run. Closing." } : { type: "none" };
  const title = `${test ? "[TEST] " : ""}${alert.title}`;
  const body = `@${owner} ${test ? "This is a simulated failure to test alerting. Nothing is wrong with production.\n\n" : ""}${alert.body}\n\n${marker(alert.failing)}`;
  if (!open) return { type: "open", title, body };
  return open.body.includes(marker(alert.failing)) ? { type: "none" } : { type: "comment", issue: open.number, title, body };
}

function readRun(path: string): { at: number; checks: Check[] } | null {
  try {
    const run = JSON.parse(readFileSync(path, "utf8")) as { at: number; checks: Check[] };
    return Array.isArray(run.checks) && run.checks.length ? run : null;
  } catch {
    return null;
  }
}

async function main(runPath: string) {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GITHUB_RUN_ID, GITHUB_API_URL = "https://api.github.com", GITHUB_SERVER_URL = "https://github.com", SIMULATE_FAILURE } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_REPOSITORY_OWNER) throw new Error("GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_REPOSITORY_OWNER are required.");
  const github = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}${path}`, {
      method,
      headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  };

  const test = Boolean(SIMULATE_FAILURE);
  const label = test ? "status-alert-test" : "status-alert";
  const alert = describeRun(readRun(runPath), `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`);
  const issues = await github<Array<{ number: number; body: string | null; user: { login: string } }>>("GET", `/issues?state=open&labels=${label}&per_page=100`);
  const mine = issues.find((i) => i.user.login === "github-actions[bot]");
  const action = decide(alert, mine ? { number: mine.number, body: mine.body ?? "" } : null, GITHUB_REPOSITORY_OWNER, test);

  if (action.type === "open") {
    const issue = await github<{ html_url: string }>("POST", "/issues", { title: action.title, body: action.body, labels: [label], assignees: [GITHUB_REPOSITORY_OWNER] });
    console.log(`Alert opened: ${issue.html_url}`);
  } else if (action.type === "comment") {
    // The issue itself keeps the latest state, so the next run compares against it.
    await github("POST", `/issues/${action.issue}/comments`, { body: action.body });
    await github("PATCH", `/issues/${action.issue}`, { title: action.title, body: action.body });
    console.log(`Alert updated: #${action.issue}`);
  } else if (action.type === "close") {
    await github("POST", `/issues/${action.issue}/comments`, { body: action.body });
    await github("PATCH", `/issues/${action.issue}`, { state: "closed" });
    console.log(`Alert closed: #${action.issue}`);
  } else {
    console.log(alert.failing.length ? "Already alerted." : "All checks passed.");
  }

  // Fail the run too: it shows red in Actions, and GitHub sends its own failed-run email.
  if (alert.failing.length) {
    console.error(`::error::${alert.title}`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [runPath] = process.argv.slice(2);
  if (!runPath) throw new Error("Usage: alert.ts <run.json>");
  await main(runPath);
}
