import type { Locator, Page } from "playwright-core";

export function buttonOrLink(root: Page | Locator, name: RegExp) {
  return root.getByRole("button", { name }).or(root.getByRole("link", { name }));
}
