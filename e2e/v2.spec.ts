import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * The V2 preview is deliberately separate from the classic app: it runs the
 * local planner, saves its state under bts:v2:* and makes no network request
 * for live data. These checks cover the whole commuter loop rather than one
 * component at a time.
 */
test.describe("V2 journey-first preview", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("plan, compare, start and resume a journey without reloading or losing it", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto("/v2");
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();

    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();

    await expect(page.getByText("Siam → Asok")).toBeVisible();
    await expect(page.getByText("Fastest")).toBeVisible();
    await page.getByText("Fastest").click();

    await expect(page.getByRole("heading", { name: "Route steps" })).toBeVisible();
    await expect(page.getByText("Board toward Kheha")).toBeVisible();
    await page.getByRole("button", { name: "Start journey" }).click();

    await expect(page.getByText("Step 1 of").first()).toBeVisible();
    await page.getByRole("button", { name: "Next step" }).click();
    await expect(page.getByText(/Ride 4 stops/).first()).toBeVisible();

    // A reload must keep the journey at the confirmed step, never trust old
    // live data, and keep the user on the resume card rather than Home.
    await page.reload();
    await expect(page.getByText("Active journey")).toBeVisible();
    await expect(page.getByText("Resume journey")).toBeVisible();
    await page.getByRole("button", { name: "Resume journey" }).click();
    await expect(page.getByText("Step 2 of")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("Home, plan comparison and active journey have no axe violations", async ({ page }) => {
    const audit = async () => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    };

    await page.goto("/v2");
    await audit();

    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();
    await audit();

    await page.getByText("Fastest").click();
    await page.getByRole("button", { name: "Start journey" }).click();
    await expect(page.getByRole("button", { name: "Next step" })).toBeVisible();
    await audit();
  });

  test("browser back steps through the planner instead of leaving the app", async ({ page }) => {
    await page.goto("/v2");
    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();
    await page.getByText("Fastest").click();
    await expect(page.getByRole("heading", { name: "Route steps" })).toBeVisible();

    await page.goBack();
    await expect(page.getByText("Choose a route").first()).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/v2");
  });

  test("nearby stations are not fetched until the rider asks for them", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem("bts:v2:favorites");
      localStorage.removeItem("bts:v2:recents");
      localStorage.removeItem("bts:v2:active");
    });
    await page.goto("/v2");
    await expect(page.getByRole("button", { name: /Use my location/ })).toBeVisible();
    await expect(page.getByText(/km away|m away/)).toHaveCount(0);
    await page.getByRole("button", { name: /Use my location/ }).click();
    await expect(page.locator(".v2-nearby-name").first()).toBeVisible();
  });
});
