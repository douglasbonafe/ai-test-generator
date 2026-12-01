/**
 * analyzer.ts
 *
 * Launches a headless Playwright browser, navigates to the target URL,
 * and extracts a structured representation of the page useful for test generation.
 *
 * Key data collected:
 *  - Page metadata (title, description, headings)
 *  - All forms with their fields and labels
 *  - Buttons, links, and standalone inputs
 *  - Visible text (trimmed) for LLM context
 *  - Raw HTML snapshot (truncated to avoid token bloat)
 */

import { chromium, Browser, Page } from "@playwright/test";
import {
  PageAnalysis,
  PageForm,
  InteractiveElement,
  Config,
} from "./types";

const MAX_HTML_LENGTH = 15_000;
const MAX_VISIBLE_TEXT = 3_000;

export class PageAnalyzer {
  private browser: Browser | null = null;

  constructor(private config: Config) {}

  async analyze(url: string): Promise<PageAnalysis> {
    this.browser = await chromium.launch({ headless: this.config.headless });
    const context = await this.browser.newContext({
      userAgent:
        "Mozilla/5.0 (compatible; AITestGenerator/1.0; +https://github.com/douglasbonafe/ai-test-generator)",
    });

    // Restore auth state if it exists (lets analyzer see authenticated pages)
    const fs = await import("fs");
    if (fs.existsSync(this.config.storageStatePath)) {
      const storageContext = await this.browser.newContext({
        storageState: this.config.storageStatePath,
        userAgent:
          "Mozilla/5.0 (compatible; AITestGenerator/1.0)",
      });
      const page = await storageContext.newPage();
      const result = await this._extractPage(page, url);
      await storageContext.close();
      return result;
    }

    const page = await context.newPage();
    const result = await this._extractPage(page, url);
    await context.close();
    return result;
  }

  private async _extractPage(page: Page, url: string): Promise<PageAnalysis> {
    await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });

    // Wait a bit for dynamic content
    await page.waitForTimeout(1_500);

    const title = await page.title();
    const description = await page
      .$eval('meta[name="description"]', (el) => el.getAttribute("content") ?? undefined)
      .catch(() => undefined);

    const h1 = await page.$eval("h1", (el) => el.textContent?.trim())
      .catch(() => undefined);

    const headings = await page.$$eval("h1,h2,h3", (els) =>
      els.map((el) => el.textContent?.trim()).filter(Boolean) as string[]
    );

    const forms = await this._extractForms(page);
    const buttons = await this._extractButtons(page);
    const links = await this._extractLinks(page);
    const inputs = await this._extractStandaloneInputs(page);

    const visibleText = await page.evaluate(() => {
      const body = document.body;
      const clone = body.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("script,style,noscript").forEach((el) => el.remove());
      return (clone.textContent || "").replace(/\s+/g, " ").trim();
    });

    const rawHtml = await page.content();

    const pageType = this._inferPageType(title, url, forms, headings);

    return {
      url,
      title,
      description,
      h1,
      headings: headings.slice(0, 10),
      forms,
      buttons: buttons.slice(0, 20),
      links: links.slice(0, 30),
      inputs,
      pageType,
      visibleText: visibleText.slice(0, MAX_VISIBLE_TEXT),
      rawHtml: rawHtml.slice(0, MAX_HTML_LENGTH),
    };
  }

  private async _extractForms(page: Page): Promise<PageForm[]> {
    return page.$$eval("form", (forms) =>
      forms.map((form) => {
        const inputs = Array.from(
          form.querySelectorAll("input,select,textarea")
        ).map((input) => {
          const el = input as HTMLInputElement;
          const id = el.id;
          const labelEl = id
            ? document.querySelector(`label[for="${id}"]`)
            : null;
          const label = labelEl?.textContent?.trim();
          const selector = el.name
            ? `[name="${el.name}"]`
            : el.id
            ? `#${el.id}`
            : el.className
            ? `.${el.className.split(" ")[0]}`
            : el.tagName.toLowerCase();

          return {
            tag: el.tagName.toLowerCase(),
            type: el.type || undefined,
            name: el.name || undefined,
            id: el.id || undefined,
            placeholder: (el as HTMLInputElement).placeholder || undefined,
            label,
            selector,
          } as {
            tag: string;
            type?: string;
            name?: string;
            id?: string;
            placeholder?: string;
            label?: string;
            selector: string;
          };
        });

        const submitBtn = form.querySelector(
          'button[type="submit"],input[type="submit"],button:not([type])'
        ) as HTMLButtonElement | null;

        return {
          id: form.id || undefined,
          action: form.action || undefined,
          method: form.method || undefined,
          fields: inputs,
          submitButton: submitBtn
            ? {
                tag: submitBtn.tagName.toLowerCase(),
                text: submitBtn.textContent?.trim() || undefined,
                selector: submitBtn.id
                  ? `#${submitBtn.id}`
                  : 'button[type="submit"]',
              }
            : undefined,
        };
      })
    );
  }

  private async _extractButtons(page: Page): Promise<InteractiveElement[]> {
    return page.$$eval("button,a[role='button'],[role='button']", (els) =>
      els.map((el) => ({
        tag: el.tagName.toLowerCase(),
        text: el.textContent?.trim().slice(0, 80) || undefined,
        id: el.id || undefined,
        ariaLabel: el.getAttribute("aria-label") || undefined,
        role: el.getAttribute("role") || undefined,
        selector: el.id ? `#${el.id}` : `button:has-text("${el.textContent?.trim().slice(0, 30)}")`,
      }))
    );
  }

  private async _extractLinks(page: Page): Promise<InteractiveElement[]> {
    return page.$$eval("a[href]", (els) =>
      els
        .filter((el) => {
          const href = el.getAttribute("href") || "";
          return !href.startsWith("javascript:") && href !== "#";
        })
        .map((el) => ({
          tag: "a",
          text: el.textContent?.trim().slice(0, 80) || undefined,
          href: el.getAttribute("href") || undefined,
          id: el.id || undefined,
          selector: el.id
            ? `#${el.id}`
            : `a:has-text("${el.textContent?.trim().slice(0, 30)}")`,
        }))
    );
  }

  private async _extractStandaloneInputs(page: Page): Promise<InteractiveElement[]> {
    return page.$$eval(
      "input:not(form input),textarea:not(form textarea)",
      (els) =>
        (els as HTMLInputElement[]).map((el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.type || undefined,
          name: el.name || undefined,
          id: el.id || undefined,
          placeholder: el.placeholder || undefined,
          selector: el.id
            ? `#${el.id}`
            : el.name
            ? `[name="${el.name}"]`
            : el.tagName.toLowerCase(),
        }))
    );
  }

  private _inferPageType(
    title: string,
    url: string,
    forms: PageForm[],
    headings: string[]
  ): PageAnalysis["pageType"] {
    const combined = [title, url, ...headings].join(" ").toLowerCase();
    if (/login|sign.?in|log.?in|entrar|acesso/.test(combined)) return "login";
    if (/dashboard|home|overview|painel/.test(combined)) return "dashboard";
    if (/register|signup|sign.?up|cadastr/.test(combined)) return "form";
    if (forms.length > 0) return "form";
    if (/list|search|result|listagem/.test(combined)) return "list";
    if (/detail|view|profile|perfil/.test(combined)) return "detail";
    return "unknown";
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }
}
