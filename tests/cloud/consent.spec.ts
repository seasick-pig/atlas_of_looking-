import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { project } from "../../supabase/functions/atlas-research/settings";
for (const mode of [
  "password",
  "retry",
  "allow",
  "wrong user",
  "wrong callback",
  "deny",
])
  test("private OAuth consent: " + mode, async ({ page, context }) => {
    const password = mode === "password" || mode === "retry";
    const id = "test-authorization";
    const uid = "11111111-1111-4111-8111-111111111111";
    const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
    const allowed = createHash("sha256").update(uid).digest("hex");
    let decision = "",
      pkce = "";
    await context.route("**/atlas-research/settings.ts*", async (r) => {
      const response = await r.fetch();
      await r.fulfill({
        response,
        body: (await response.text()).replace(/[a-f0-9]{64}/, allowed),
      });
    });
    await context.route("https://chatgpt.com/**", (r) =>
      r.fulfill({ body: "returned" }),
    );
    await context.route(project + "/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const reply = (obj: object) => route.fulfill({ json: obj });
      if (path.endsWith("/otp")) {
        const body = req.postDataJSON();
        expect(body.create_user).toBe(false);
        expect(body.code_challenge_method).toBe("s256");
        pkce = body.code_challenge;
        return reply({});
      }
      if (path.endsWith("/token")) {
        if (password) {
          expect(new URL(req.url()).searchParams.get("grant_type")).toBe(
            "password",
          );
          if (req.postDataJSON().password === "bad")
            return route.fulfill({ status: 400, json: { message: "invalid" } });
          expect(req.postDataJSON().password).toBe("fake");
        } else
          expect(
            createHash("sha256")
              .update(req.postDataJSON().code_verifier)
              .digest("base64url"),
          ).toBe(pkce);
        return reply({
          access_token: "test",
          refresh_token: "test",
          expires_in: 3600,
          token_type: "bearer",
          user: {
            id: mode === "wrong user" ? "other" : uid,
            email_confirmed_at: "test",
          },
        });
      }
      if (path.endsWith("/" + id))
        return reply({
          authorization_id: id,
          client: { id: "test", name: "ChatGPT" },
          scope: "email",
          user: { id: uid },
          redirect_uri:
            mode === "wrong callback" ? "https://example.org/" : callback,
        });
      if (path.endsWith("/consent")) {
        decision = req.postDataJSON().action;
        return reply({ redirect_url: callback + "?state=test" });
      }
      if (path.endsWith("/logout")) return reply({});
      return route.fulfill({ status: 403 });
    });
    await page.goto("/consent.html?authorization_id=" + id);
    await page.getByLabel("专用投稿邮箱").fill("test@example.org");
    if (password) {
      if (mode === "retry") {
        await page.locator("#password").fill("bad");
        await page.locator("#signin").click();
        await expect(page.getByRole("status")).toContainText("登录失败");
        await expect(page.locator("#password")).toHaveValue("");
      }
      await page.locator("#password").fill("fake");
      await page.locator("#signin").click();
      await expect(page.locator("#approve")).toBeVisible();
      expect(decision).toBe("");
      expect(
        await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      ).toEqual([0, 0]);
    } else {
      await page.getByRole("button", { name: "发送登录邮件" }).click();
      await expect(page.getByRole("status")).toContainText(
        "在同一浏览器打开邮件",
      );
      const second = await context.newPage();
      await second.goto("/consent.html?code=fake");
    }
    if (mode.startsWith("wrong")) {
      await expect(page.getByRole("status")).toContainText("未通过验证");
      expect(decision).toBe("");
    } else {
      await page
        .getByRole("button", {
          name: mode === "allow" || password ? "同意授权" : "拒绝",
        })
        .click();
      await expect(page).toHaveURL(callback + "?state=test");
      expect(decision).toBe(mode === "allow" || password ? "approve" : "deny");
    }
    expect(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
    ).toEqual([0, 0]);
  });

for (const valid of [true, false])
  test("dashboard recovery authorized=" + valid, async ({ page }) => {
    const uid = "11111111-1111-4111-8111-111111111111";
    await page.route("**/atlas-research/settings.ts*", async (r) => {
      const response = await r.fetch();
      await r.fulfill({
        response,
        body: (await response.text()).replace(
          /[a-f0-9]{64}/,
          createHash("sha256").update(uid).digest("hex"),
        ),
      });
    });
    let updates = 0;
    await page.route(project + "/**", async (r) => {
      const req = r.request();
      if (req.method() === "PUT") {
        updates++;
        expect(req.postDataJSON()).toEqual({ password: "test-only-12345" });
      }
      await r.fulfill({
        json: { id: valid ? uid : "other", email_confirmed_at: "test" },
      });
    });
    await page.goto("/#access_token=fake&refresh_token=example&type=recovery");
    if (valid) {
      await page.locator("#newPass").fill("test-only-12345");
      await page.locator("#repeatPass").fill("different");
      await page.locator("#savePass").click();
      expect(updates).toBe(0);
      await page.locator("#repeatPass").fill("test-only-12345");
      await page.locator("#savePass").click();
      await expect(page.getByRole("status")).toContainText("密码已更新");
    } else {
      await expect(page.getByRole("status")).toContainText("无法验证");
      await expect(page.locator("#reset")).toBeHidden();
    }
    expect(updates).toBe(valid ? 1 : 0);
    expect(page.url()).not.toContain("#");
    expect(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
    ).toBe(0);
  });
