import { expect, test } from "@playwright/test";

test("libraries have independent routes and show only published entries", async ({ page }) => {
  await page.goto("/skills");
  await expect(page.getByRole("heading", { name: "Skills library" })).toBeVisible();
  await expect(page.getByText("There are no published skills yet.")).toBeVisible();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Coding" }).click();
  await expect(page.getByRole("heading", { name: "AI coding library" })).toBeVisible();
  await page.getByRole("link", { name: "Verify AI-generated changes" }).click();
  await expect(page.getByRole("heading", { name: "Verify AI-generated changes" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Reference documentation" })).toBeVisible();
  await page.goto("/skills/unpublished");
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
});
