import assert from "node:assert/strict";
import { test } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { preparePackage } from "../src/lib/package.ts";

globalThis.window = { crypto: globalThis.crypto };
globalThis.isTauri = true;

for (const firmwareSha256 of ["ipsw-hash", null]) {
  const mode = firmwareSha256 ? "install" : "uninstall";
  test(`${mode} prepares automatic and local packages with the expected firmware choice`, async () => {
    for (const localPackage of [null, { digest: "local-hash" }]) {
      mockIPC((command, args) => {
        assert.equal(command, "prepare_package");
        assert.deepEqual(args, {
          firmwareSha256,
          localDigest: localPackage?.digest ?? null,
        });
        return { digest: "ready-hash" };
      });
      assert.deepEqual(await preparePackage(firmwareSha256, localPackage), {
        digest: "ready-hash",
      });
    }
  });
}
