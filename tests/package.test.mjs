import assert from "node:assert/strict";
import { test } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { preparePackage } from "../src/lib/package.ts";

globalThis.window = { crypto: globalThis.crypto };
globalThis.isTauri = true;

for (const firmwareSha256 of ["ipsw-hash", null]) {
  const mode = firmwareSha256 ? "install" : "uninstall";
  test(`${mode} sends the selected channel and only the local file's digest`, async () => {
    const sources = [{ channel: "stable" }, { channel: "local", digest: "local-hash" }];
    if (firmwareSha256) sources.push({ channel: "beta" });
    for (const source of sources) {
      mockIPC((command, args) => {
        assert.equal(command, "prepare_package");
        assert.deepEqual(args, { firmwareSha256, source });
        return { digest: "ready-hash" };
      });
      const selection =
        source.channel === "local"
          ? { channel: "local", file: { filename: "repriseos.zip", digest: source.digest } }
          : source;
      assert.deepEqual(await preparePackage(firmwareSha256, selection), {
        digest: "ready-hash",
      });
    }
  });
}

test("a missing local ZIP never starts a download", async () => {
  mockIPC(() => assert.fail("Unexpected package request"));
  await assert.rejects(
    preparePackage("ipsw-hash", { channel: "local", file: null }),
    /Choose a local package/,
  );
});
