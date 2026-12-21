import { expect, test } from "@playwright/test";

interface HealthResponse {
  status: string;
  service: string;
}

interface CatalogResponse {
  models: Array<Record<string, unknown>>;
  nextCursor: string | null;
}

function assertPageSecurityHeaders(headers: Record<string, string>) {
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["x-powered-by"]).toBeUndefined();
  const csp = headers["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
}

test("health and catalog APIs enforce security headers, caching, and input validation", async ({
  request,
}) => {
  const healthRes = await request.get("/api/health");
  expect(healthRes.status()).toBe(200);
  const healthHeaders = healthRes.headers();
  expect(healthHeaders["cache-control"]).toContain("no-store");
  expect(healthHeaders["x-content-type-options"]).toBe("nosniff");
  expect(healthHeaders["x-frame-options"]).toBe("DENY");
  expect(healthHeaders["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(healthHeaders["x-powered-by"]).toBeUndefined();
  expect(healthHeaders["content-security-policy"]).toContain("default-src 'none'");
  expect(healthHeaders["content-security-policy"]).toContain("frame-ancestors 'none'");

  const healthBody = (await healthRes.json()) as HealthResponse;
  expect(healthBody).toEqual({ status: "ok", service: "bench101-web" });

  const badLimitRes = await request.get("/api/catalog/models?limit=999");
  expect(badLimitRes.status()).toBe(400);
  expect(badLimitRes.headers()["cache-control"]).toContain("no-store");

  const catalogRes = await request.get("/api/catalog/models");
  expect(catalogRes.status()).toBe(200);
  expect(catalogRes.headers()["cache-control"]).toContain("s-maxage=300");

  const catalogBody = (await catalogRes.json()) as CatalogResponse;
  expect(Array.isArray(catalogBody.models)).toBe(true);
  expect(
    catalogBody.nextCursor === null || typeof catalogBody.nextCursor === "string",
  ).toBe(true);
});

test("public catalog routes render cleanly with security headers and zero console/page errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const homeResponse = await page.goto("/");
  expect(homeResponse).not.toBeNull();
  expect(homeResponse?.status()).toBe(200);
  assertPageSecurityHeaders(homeResponse?.headers() ?? {});

  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator("h1").first()).toBeVisible();

  const modelsLink = page.locator('a[href="/models"]').first();
  await expect(modelsLink).toBeVisible();
  await modelsLink.click();
  await page.waitForURL(/\/models(?:\?.*)?$/);

  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator("h1").first()).toBeVisible();

  const detailLinks = page.locator('a[href^="/models/"]');
  if (process.env.E2E_EXPECT_PUBLISHED_MODEL === "1") {
    await expect(detailLinks.first()).toBeVisible();
  }
  if ((await detailLinks.count()) > 0) {
    await detailLinks.first().click();
    await page.waitForURL(/\/models\/[^/]+/);
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("h1").first()).toBeVisible();
  }

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("keyboard Tab moves focus to a visible focusable element", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");

  const focusInfo = await page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) {
      return null;
    }
    const rect = active.getBoundingClientRect();
    const style = window.getComputedStyle(active);
    return {
      tag: active.tagName,
      focusVisible: active.matches(":focus-visible"),
      width: rect.width,
      height: rect.height,
      outlineStyle: style.outlineStyle,
      boxShadow: style.boxShadow,
    };
  });

  expect(focusInfo).not.toBeNull();
  expect(focusInfo?.focusVisible).toBe(true);
  expect(focusInfo?.width).toBeGreaterThan(0);
  expect(focusInfo?.height).toBeGreaterThan(0);
  expect(
    focusInfo?.outlineStyle !== "none" || focusInfo?.boxShadow !== "none",
  ).toBe(true);
});

test("mobile viewport (375x812) has no horizontal overflow across catalog routes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });

  for (const path of ["/", "/models"]) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);
  }

  const detailLinks = page.locator('a[href^="/models/"]');
  if (process.env.E2E_EXPECT_PUBLISHED_MODEL === "1") {
    await expect(detailLinks.first()).toBeVisible();
  }
  if ((await detailLinks.count()) > 0) {
    await detailLinks.first().click();
    await page.waitForURL(/\/models\/[^/]+/);
    const hasDetailOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasDetailOverflow).toBe(false);
  }
});
