import { Checkable } from "../components/fields/Checkable.js";
import { FormChecks } from "../components/ValidationMessages.js";
import { performAction } from "../utils/action.js";
import { origin, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { VerificationPage } from "./VerificationPage.js";

export class GuidelinesPage {
  static readonly url = origin + "/guidelines.php?request";

  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "GuidelinesPage");
  }

  async acceptUndertaking() {
    const { page, activity } = this.context;
    await page.goto(GuidelinesPage.url);
    const form = page.locator("form").filter({ hasText: /I have read and understood the above guidelines/i });
    const checkbox = named(form.getByRole("checkbox"), "undertaking");
    await activity.ready(checkbox);
    const checks = new FormChecks();
    checks.add("Undertaking", await new Checkable(checkbox, activity).fill(true));
    checks.assertValid();
    const submit = named(form.getByRole("button", { name: "Submit", exact: true }), "submit");
    await performAction(submit, activity, VerificationPage.isRequestUrl);
  }
}
