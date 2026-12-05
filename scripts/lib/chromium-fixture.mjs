import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function dumpChromiumFixture(fixture, { virtualTimeMs = 5000, maxBytes = 10 * 1024 * 1024 } = {}) {
  const browsers = [...new Set([process.env.CHROME_BIN, "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome-headless-shell"].filter(Boolean))];
  for (const browser of browsers) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const profile = mkdtempSync(join(tmpdir(), "hh-ci-chrome-"));
      let result;
      try {
        // Each launch uses a fresh profile. A runner without a desktop bus
        // must not try to autolaunch one or inherit another job's session.
        const env = { ...process.env };
        if (process.platform === "linux") env.DBUS_SESSION_BUS_ADDRESS = "unix:path=" + join(profile, "no-session-bus");
        result = spawnSync(browser, [
          "--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
          "--disable-background-networking", "--disable-component-update",
          "--disable-extensions", "--disable-sync", "--no-default-browser-check", "--no-first-run",
          "--user-data-dir=" + profile, "--virtual-time-budget=" + virtualTimeMs,
          "--dump-dom", pathToFileURL(fixture).href
        ], {
          env, encoding: "utf8", timeout: 45000, killSignal: "SIGKILL",
          maxBuffer: maxBytes, stdio: ["ignore", "pipe", "pipe"]
        });
      } finally {
        rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
      if (result.error?.code === "ENOENT") break;
      if (!result.error && !result.signal && result.status === 0) return { html: result.stdout, browser };
      const code = result.error?.code ?? "none";
      const reason = [`browser=${browser}`, `attempt=${attempt}`, `exit=${result.status}`, `signal=${result.signal ?? "none"}`, `error=${code}`].join(" ");
      const diagnostics = String(result.stderr || result.error?.message || "").trim().slice(-5000);
      // Retry only a process failure with no DOM. A rendered test failure is
      // evaluated by the caller and cannot be retried or reclassified here.
      if (attempt === 1 && !result.stdout?.trim() && (code === "ETIMEDOUT" || (!result.error && (result.signal || result.status !== 0)))) {
        console.warn("Chromium exited before returning a DOM; retrying once: " + reason);
        continue;
      }
      throw new Error("Chromium could not dump fixture DOM: " + reason + "\n" + diagnostics);
    }
  }
  throw new Error("A real Chrome/Chromium binary is required. Set CHROME_BIN to its executable path.");
}
