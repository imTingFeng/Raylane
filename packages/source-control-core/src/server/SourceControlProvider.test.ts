import { assert, it } from "@effect/vitest";

import {
  repositoryPathFromRemoteUrl,
  transportSafeSourceControlErrorValue,
} from "./SourceControlProvider.ts";

it("removes URL credentials, query parameters, and fragments from error transport values", () => {
  assert.strictEqual(
    transportSafeSourceControlErrorValue(
      "https://user:secret@example.test/org/repo/pull/42?token=secret#discussion",
    ),
    "https://example.test/org/repo/pull/42",
  );
});

it.each([
  ["git@github.com:RaylaneTools/raylane.git", "RaylaneTools/raylane"],
  ["github.com:RaylaneTools/raylane.git", "RaylaneTools/raylane"],
  ["gitlab.com:RaylaneTools/platform/raylane", "RaylaneTools/platform/raylane"],
  ["https://github.com/RaylaneTools/raylane.git", "RaylaneTools/raylane"],
  ["https://github.com/RaylaneTools/raylane.git?view=compact", "RaylaneTools/raylane"],
  ["https://github.com/RaylaneTools/raylane.git#section", "RaylaneTools/raylane"],
  ["C:/repos/raylane", null],
])("reads the repository path of %s", (remoteUrl, expected) => {
  assert.strictEqual(repositoryPathFromRemoteUrl(remoteUrl), expected);
});
