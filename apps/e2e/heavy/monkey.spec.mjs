// Somebody presses everything in every section without reading. The order is random but the same in every run.
import { expect, go, PHONE, test } from "./kit.mjs";

const SECTIONS = ["operations-hub", "sales", "hr", "finance", "products", "warehouse", "time", "legal-advisor", "support", "call-center", "website", "smart-automations", "reputation-intelligence", "google-scoring", "usage", "ai-agent", "command-center"];
const JUNK = ["", " ", "x", "-1", "0", "1e3", "99999999999", "2026-02-29", "عربي", "👍🏽", "<b>x</b>", "a@b.c", "https://nothing.invalid", "'\"\\%_", "x".repeat(400)];

/** Small random numbers from a seed (mulberry32). */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One thing a person could do on this screen; returns what was done. */
const act = (page, dice) =>
  page.evaluate(([a, b, junk]) => {
    const scope = document.querySelector('[role="alertdialog"][aria-modal="true"], [role="dialog"]') ?? document.querySelector("main");
    if (!scope) return "nothing on the screen";
    const all = [...scope.querySelectorAll("button, a[href], input, select, textarea, summary, [role=option]")].filter((e) => {
      const box = e.getBoundingClientRect();
      // Links that leave the section, and printing, are not what is tested here.
      return box.width && box.height && !e.disabled && e.type !== "file" && !e.closest("[aria-hidden=true]") && !(e.tagName === "A" && !e.getAttribute("href").startsWith("#")) && !/print/i.test(e.textContent);
    });
    if (!all.length) return "nothing to press";
    const e = all[Math.floor(a * all.length)];
    const name = `${e.tagName.toLowerCase()} ${(e.getAttribute("aria-label") ?? e.labels?.[0]?.textContent ?? e.textContent ?? "").trim().slice(0, 40)}`;
    if (e.tagName === "SELECT") {
      e.selectedIndex = Math.floor(b * e.options.length);
      e.dispatchEvent(new Event("change", { bubbles: true }));
      return `${name} = ${e.value}`;
    }
    if (e.tagName === "BUTTON" && e.getAttribute("role") === "combobox") {
      // A list of ours: opened, and one of its choices picked, as the browser's own was.
      if (e.getAttribute("aria-expanded") !== "true") e.click();
      return new Promise((done) => setTimeout(() => {
        const offered = [...document.getElementById(e.getAttribute("aria-controls"))?.querySelectorAll('[role="option"]') ?? []];
        const one = offered[Math.floor(b * offered.length)];
        one?.click();
        done(`${name} = ${one?.dataset.value}`);
      }, 30));
    }
    if (["INPUT", "TEXTAREA"].includes(e.tagName) && !["checkbox", "radio"].includes(e.type)) {
      const value = junk[Math.floor(b * junk.length)];
      Object.getOwnPropertyDescriptor(e.tagName === "INPUT" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, "value").set.call(e, value);
      e.dispatchEvent(new Event("input", { bubbles: true }));
      return `${name} = ${e.value.slice(0, 30)}`;
    }
    e.click();
    if (b > 0.8) e.click();
    return name;
  }, [dice(), dice(), JUNK]);

for (const [i, section] of SECTIONS.entries()) {
  test(`${section}: pressed at random`, async ({ open }) => {
    // Every third one is on a phone in Arabic.
    const page = await open("monkey", i % 3 === 2 ? { ...PHONE, lang: "ar" } : {});
    for (const s of [400, 403, 404, 405, 409, 422, 429]) page.allowed.add(s);
    const crashes = [];
    page.on("pageerror", (e) => crashes.push(e.message));
    const trail = [];
    const dice = random(1000 + i);
    await go(page, `/${section}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const until = Date.now() + 25_000;
    for (let n = 0; n < 90 && Date.now() < until && !crashes.length; n++) {
      trail.push(await act(page, dice).catch((e) => `the page changed: ${e.message.slice(0, 60)}`));
      await page.waitForTimeout(60);
      if (dice() > 0.93) await page.keyboard.press("Escape");
      if (!page.url().includes(`/${section}`)) await go(page, `/${section}`);
    }
    if (crashes.length) console.log(`${section} crashed after:\n${trail.slice(-12).join("\n")}`);
    expect(crashes).toEqual([]);
    // Whatever was saved on the way, the section still opens.
    await go(page, `/${section}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status", { name: /Loading|جارٍ التحميل/ })).toHaveCount(0);
  });
}
