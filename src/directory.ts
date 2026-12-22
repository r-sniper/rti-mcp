import { chromium } from "playwright-core";
import { DirectoryPage } from "./pages/DirectoryPage.js";
import { PortalActivity } from "./utils/activity.js";
import { browserAction } from "./utils/browserLog.js";

export interface Authority {
  id: string;
  name: string;
  ministry: string;
}

export async function loadDirectory(): Promise<Authority[]> {
  const target = { page: "DirectoryPage" };
  const browser = await browserAction(target, "launch", () => chromium.launch({ channel: "chrome" }));
  try {
    const page = await browserAction(target, "newPage", () => browser.newPage());
    return await new DirectoryPage({ page, activity: new PortalActivity(page) }).load();
  } finally {
    await browserAction(target, "close", () => browser.close());
  }
}

export function search(authorities: Authority[], query: string) {
  const keyword = query.toLowerCase();
  const terms = keyword.split(/\s+/);
  return authorities
    .map((authority) => {
      const name = authority.name.toLowerCase();
      const initials = name.replace(/\b(of|the|and|for)\b/g, "").match(/\b[a-z]/g)?.join("");
      const exact = name === keyword || name.includes("(" + keyword + ")") || initials === keyword;
      return { authority, exact, matches: exact || terms.every((term) => name.includes(term)) };
    })
    .filter((item) => item.matches)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.authority.name.length - b.authority.name.length)
    .slice(0, 8)
    .map((item) => item.authority);
}
