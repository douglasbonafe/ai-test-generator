// The generated spec must FAIL on every defect injected into the fixture site
// (see BUGS in fixtures/server.mjs), and exactly the expected tests must fail,
// so a crash or a wrong test cannot pass as a detection. Run after `npm run demo:generate`.
import { spawnSync } from "node:child_process";

const EXPECTED = {
  "accepts-any-password": ["invalid_password", "lockout"],
  "accepts-empty-fields": ["empty_fields"],
  "silent-error": ["empty_fields", "invalid_password", "lockout"],
  "broken-reset-link": ["reset_link"],
  "no-welcome": ["valid_login"],
  "no-lockout": ["lockout"],
  "lockout-off-by-one": ["lockout"],
};

let missed = 0;
for (const [bug, expected] of Object.entries(EXPECTED)) {
  const run = spawnSync("npx", ["playwright", "test", "--project=chromium", "--reporter=json", "--retries=0"], {
    env: { ...process.env, FIXTURE_BUG: bug, BASE_URL: "" },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let failed = [];
  try {
    const walk = (s) => [...(s.specs ?? []), ...(s.suites ?? []).flatMap(walk)];
    failed = JSON.parse(run.stdout).suites.flatMap(walk).filter((s) => !s.ok).map((s) => s.title.split(":")[0]).sort();
  } catch {
    console.error(run.stdout.slice(0, 2000), run.stderr.slice(0, 2000));
  }
  const ok = run.status === 1 && JSON.stringify(failed) === JSON.stringify(expected);
  if (!ok) missed++;
  console.log(`${ok ? "caught" : "MISSED"}  ${bug}  failed: [${failed}]  expected: [${expected}]`);
}
process.exit(missed ? 1 : 0);
