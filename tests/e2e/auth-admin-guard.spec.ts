import { expect, test } from "@playwright/test";

function isBlockedAdminNavigation(status: number, finalUrl: string): boolean {
  const pathname = new URL(finalUrl).pathname;
  if ([401, 403, 404].includes(status)) {
    return true;
  }
  return pathname !== "/admin" && !pathname.startsWith("/admin/");
}

test("unauthenticated /admin access is blocked or redirected", async ({ page }) => {
  const response = await page.goto("/admin");
  expect(response).not.toBeNull();

  const status = response?.status() ?? 0;
  const cacheControl = response?.headers()["cache-control"] ?? "";
  expect(cacheControl).not.toContain("public");
  expect(isBlockedAdminNavigation(status, page.url())).toBe(true);
});

test("forged cookies and authorization headers do not grant /admin access", async ({
  context,
  page,
  request,
}) => {
  const baseUrl = test.info().project.use.baseURL ?? "http://127.0.0.1:3000";
  await context.addCookies([
    { name: "sb-access-token", value: "forged-token", url: baseUrl },
    { name: "bench101_role", value: "admin", url: baseUrl },
  ]);

  const pageResponse = await page.goto("/admin");
  expect(pageResponse).not.toBeNull();
  expect(pageResponse?.headers()["cache-control"] ?? "").not.toContain("public");
  expect(
    isBlockedAdminNavigation(pageResponse?.status() ?? 0, page.url()),
  ).toBe(true);

  const apiResponse = await request.get("/admin", {
    headers: {
      Authorization: "Bearer forged-admin-token",
      "x-user-role": "admin",
      Cookie: "sb-access-token=forged-token; bench101_role=admin",
    },
    maxRedirects: 0,
  });
  expect([302, 303, 307, 308, 401, 403, 404]).toContain(apiResponse.status());
  expect(apiResponse.headers()["cache-control"] ?? "").not.toContain("public");
});

test.describe("live admin RBAC (requires E2E_ADMIN_TEST_ENABLED=1)", () => {
  test.skip(
    process.env.E2E_ADMIN_TEST_ENABLED !== "1",
    "Admin backend and seeded test accounts are not enabled",
  );

  test("non-admin session is denied /admin and admin session receives private no-store response", async ({
    request,
  }) => {
    const nonAdminCookie = process.env.E2E_NON_ADMIN_COOKIE ?? "";
    const adminCookie = process.env.E2E_ADMIN_COOKIE ?? "";
    expect(nonAdminCookie.length).toBeGreaterThan(0);
    expect(adminCookie.length).toBeGreaterThan(0);

    const nonAdminRes = await request.get("/admin", {
      headers: { Cookie: nonAdminCookie },
      maxRedirects: 0,
    });
    expect([302, 303, 307, 308, 401, 403]).toContain(nonAdminRes.status());
    expect(nonAdminRes.headers()["cache-control"] ?? "").not.toContain("public");

    const adminRes = await request.get("/admin", {
      headers: { Cookie: adminCookie },
    });
    expect(adminRes.status()).toBe(200);
    expect(adminRes.headers()["cache-control"] ?? "").toContain("no-store");
  });
});
