import { expect, test } from "@playwright/test";

test("UX-01: shortlist survives searches and evidence opens from the keyboard on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const alpha = { slug: "split-alpha", name: "Split Alpha", lifecycleStatus: "active" };
  const beta = { slug: "split-beta", name: "Split Beta", lifecycleStatus: "active" };
  await page.route((url) => url.pathname === "/api/catalog/models", (route) => {
    const term = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({ json: { models: term === "Beta" ? [beta] : [alpha], nextCursor: null } });
  });
  await page.route("**/api/recommendations", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      prompt: "Choose a model for calling tools.",
      models: [alpha.slug, beta.slug],
      task: "function_tool_calling",
    });
    return route.fulfill({
      json: {
        status: "results",
        task: "function_tool_calling",
        method: "benchmark",
        picks: [alpha, beta].map((model) => ({
          ...model,
          evidence: {
            metric: "accuracy_pct",
            value: "90",
            unit: "%",
            protocol: "bfcl-v4-2026-04-standard",
            date: "2026-04-01",
            source: "https://evidence.example/split-public",
            attribution: "Synthetic evidence",
          },
        })),
      },
    });
  });

  await page.goto("/recommend");
  await page.getByRole("checkbox", { name: alpha.name }).check();
  await page.getByRole("textbox", { name: "Search models" }).fill("Beta");
  await page.getByRole("checkbox", { name: beta.name }).check();
  await expect(page.getByRole("checkbox", { name: alpha.name })).toBeChecked();
  await page.locator("textarea[name=prompt]").fill("Choose a model for calling tools.");
  await page.getByRole("combobox", { name: "Task category" }).selectOption("function_tool_calling");
  await page.getByRole("button", { name: "Compare models" }).click();
  await expect(page.getByText("Benchmark ordering", { exact: true })).toBeVisible();

  const disclosure = page.locator("summary").filter({ hasText: alpha.name });
  await disclosure.focus();
  await page.keyboard.press("Enter");
  const evidence = disclosure.locator("..").getByRole("link", { name: "Benchmark source" });
  await expect(evidence).toBeVisible();
  await expect(evidence).toHaveAttribute("href", "https://evidence.example/split-public");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
