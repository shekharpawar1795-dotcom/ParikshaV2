import sharp from "sharp";
import { browser, page as p } from "./browser.js";
import assert from "node:assert/strict";
import Excel from "exceljs";
p.setDefaultTimeout(6500);
const click = (name) =>
  p.getByRole("button", { name, exact: true }).first().click();
try {
  await p.setViewportSize({ width: 390, height: 840 });
  await p.screenshot({ path: "/tmp/phone.png" });
  await click("Take free test");
  await p.getByRole("checkbox").check();
  await click("Start test");
  await p.locator(".question").waitFor();
  let count = 0;
  p.on("request", (r) => {
    if (r.url().includes("/api/")) count++;
  });
  await p.waitForTimeout(2600);
  assert.equal(count, 0);
  await p.locator(".option").nth(1).click();
  await click("Save & next");
  await p.locator(".option").first().click();
  await p.reload();
  await p.locator(".chosen").waitFor();
  await click("Submit");
  await click("Confirm submission");
  await p.locator(".solution").waitFor();
  console.log(await p.locator("h2").first().innerText());
  await click("Results");
  await click("Test series");
  await p.locator(".card").nth(1).click();
  await p.getByText("Simulate purchase", { exact: false }).click();
  await click("View instructions");
  await click("Account");
  await click("Switch to admin");
  await click("Admin");
  await click("Reports");
  await p.getByText("Performance by paper version").waitFor();
  await click("Analyse");
  await p.getByText("Average score %").waitFor();
  await click("Database");
  await p.getByText("Allocated size").waitFor();
  await click("Payments");
  await p.getByText("Order history").waitFor();
  await click("Series");
  await click("Edit series");
  await p.getByText("Reuse from question bank").click();
  await click("Search bank");
  await p.getByRole("button", { name: "Use question" }).first().waitFor();
  p.once("dialog", (d) => d.accept());
  await click("← Back");
  await click("New series");
  await p.getByLabel("Series name").fill("Trial");
  await p.getByLabel("Exam category").fill("Demo");
  await p.getByLabel("Instructions before test").fill("Take care");
  await click("Bulk import");
  const download = p.waitForEvent("download");
  await click("Image questions");
  await click("Download template");
  const wb = new Excel.Workbook();
  await wb.xlsx.readFile(await (await download).path());
  const sheet = wb.worksheets[0];
  const row = {
    Image: "demo.png",
    Type: "TRUE_FALSE",
    EN: "2 + 2 = 4",
    Answer: "TRUE",
    Explanation_EN: "Adding two and two gives four",
  };
  sheet.getRow(1).eachCell((c, i) => {
    sheet.getCell(2, i).value = row[c.text] || "";
  });
  await p.locator("input[multiple]").setInputFiles([
    {
      name: "demo.png",
      mimeType: "image/png",
      buffer: await sharp({
        create: { width: 64, height: 40, channels: 3, background: "#146080" },
      })
        .png()
        .toBuffer(),
    },
    {
      name: "demo.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await wb.xlsx.writeBuffer()),
    },
  ]);
  await click("Import for review");
  await p.getByText("Question 1", { exact: true }).waitFor();
  await p.locator(".editor img").first().waitFor();
  await click("Publish series");
  await p.getByText("Trial · Published").first().waitFor();
  await click("Account");
  await click("Switch to student");
  await p.locator(".card").filter({ hasText: "Trial" }).click();
  await click("View instructions");
  await p.getByRole("checkbox").check();
  await click("Start test");
  await p.waitForFunction(
    () => document.querySelector(".question img")?.naturalWidth === 64,
  );
  await p.locator(".question img").click();
  await p.locator(".dialog img").waitFor();
  await click("Close");
  await click("Submit");
  await click("Confirm submission");
  await p.locator(".solution").waitFor();
  await click("Results");
  console.log("UI, import, protected student display and zoom passed");
  await click("Account");
  await click("Try email sign-in");
  await p.getByText("Sign in", { exact: true }).first().waitFor();
  const email = "student@example.com";
  for (const action of ["Register", "Forgot password?"]) {
    await click("Account");
    await click(action);
    await p.locator('[name="email"]').fill(email);
    await click(
      action === "Register" ? "Send verification link" : "Send reset link",
    );
    await p.getByText("Open demo email link").click();
    const password = action + " Test password 2026";
    await p.locator('[name="password"]').fill(password);
    await p.locator('[name="confirmPassword"]').fill(password);
    await click("Save password");
    await p.locator('[name="email"]').fill(email);
    await p.locator('[name="password"]').fill(password);
    await click("Sign in");
    await p.locator(".profile b").waitFor();
    await p.reload();
    await p.locator(".profile b").waitFor();
    await click("Account");
    await p.getByText(email, { exact: true }).waitFor();
    await click("Sign out");
    await p.locator(".profile").filter({ hasText: "Sign in" }).waitFor();
  }
  console.log(
    "Registration, session restore, sign-out and password reset passed",
  );
} finally {
  console.log((await p.locator("body").innerText()).slice(-400));
  await browser.close();
}
