import * as NodeAssert from "node:assert/strict";
import * as NodePath from "node:path";

/** Exercise the mobile PWA through an isolated paired gateway. */
export async function verifyMobile({ page, hostA, pair, failures }) {
  page.setDefaultTimeout(60000);

  await pair(page, hostA, 2);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const back = () => button("Back to conversations").click();
  console.log("Paired and opened thread");
  await back();
  const pills = page.locator(".project-pills button");
  NodeAssert.match(await pills.nth(2).innerText(), /^Project 43 /);
  await page.locator(".threads").evaluate((e) => (e.scrollTop = e.scrollHeight));
  await page.waitForFunction(() => document.querySelector(".threads").scrollTop > 0);
  await page.reload();
  await page.waitForFunction(() => document.querySelector(".threads")?.scrollTop > 0);
  const checkWidth = async () =>
    NodeAssert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [
            ...document.querySelectorAll(".workspace header,.threads,.composer,.project-picker"),
          ].every(
            (e) =>
              e.getBoundingClientRect().right <= innerWidth + 1 &&
              e.getBoundingClientRect().bottom <= innerHeight + 1,
          ),
      ),
    );
  await checkWidth();
  NodeAssert.ok(
    await page.evaluate(
      () =>
        document.querySelector(".threads").getBoundingClientRect().top >=
        document.querySelector(".project-pills").getBoundingClientRect().bottom,
    ),
  );
  if (process.env.REMOTE_SHOTS)
    await page.screenshot({ path: NodePath.join(process.env.REMOTE_SHOTS, "list.png") });
  await pills.nth(2).click();
  await button("New conversation").click();
  await checkWidth();
  NodeAssert.match(
    await page.locator(".project-options button[aria-pressed=true]").innerText(),
    /^Project 43 /,
  );
  if (process.env.REMOTE_SHOTS)
    await page.screenshot({ path: NodePath.join(process.env.REMOTE_SHOTS, "pick.png") });
  await page.locator(".project-options button").nth(1).click();
  await button("Create conversation").click({ clickCount: 2 });
  await page.locator(".detail-pane h2").filter({ hasText: "New thread" }).waitFor();
  NodeAssert.equal(hostA.created.size, 1);
  const row = [...hostA.created.values()][0];
  NodeAssert.equal(row.projectId, "p42");
  await page.setViewportSize({ width: 320, height: 410 });
  await button("Attach photos or files").click();
  await button("Photos").waitFor();
  await page.getByLabel("Choose photos").setInputFiles({
    name: "pic.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  const payload = Buffer.alloc(156000, 7);
  await page.getByLabel("Choose files").setInputFiles([
    { name: "note.txt", mimeType: "text/plain", buffer: payload },
    { name: "remove.txt", mimeType: "text/plain", buffer: Buffer.from("omit") },
  ]);
  await button("Remove remove.txt").click();
  await checkWidth();
  await page.getByLabel("Message", { exact: true }).fill("test attachments");
  if (process.env.REMOTE_SHOTS)
    await page.screenshot({ path: NodePath.join(process.env.REMOTE_SHOTS, "detail.png") });
  hostA.setUnavailable(true);
  await button("Send").click();
  await page.locator(".toast").waitFor();
  NodeAssert.equal(hostA.fileMessages.length, 0);
  NodeAssert.equal(
    await page.getByLabel("Message", { exact: true }).inputValue(),
    "test attachments",
  );
  hostA.setUnavailable(false);
  await button("Dismiss").click();
  await button("Send").click();
  await page.getByText("test attachments", { exact: true }).waitFor();
  NodeAssert.equal(hostA.fileMessages.length, 1);
  const sent = hostA.fileMessages[0];
  NodeAssert.equal(sent.threadId, row.id);
  NodeAssert.equal(sent.attachmentIds.length, 2);
  NodeAssert.deepEqual(Buffer.concat(hostA.uploaded.get(sent.attachmentIds[1])), payload);
  await page.reload();
  await page.locator(".detail-pane h2").filter({ hasText: "New thread" }).waitFor();
  await checkWidth();
  await back();
  await page.reload();
  await page.locator(".threads").waitFor();
  NodeAssert.match(
    await page.locator(".project-pills [aria-selected=true]").innerText(),
    /^Project 42 /,
  );
  await button("Device and plugins").click();
  await page.locator(".sheet button").filter({ hasText: /Lock/ }).first().click();
  await page.reload();
  await button("Reconnect saved device").waitFor();
  NodeAssert.deepEqual(failures, []);
  console.log("Mobile navigation, creation, uploads, refresh and manual lock passed");
}
