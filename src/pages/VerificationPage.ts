import { Captcha } from "../components/Captcha.js";
import { EmailForm } from "../components/EmailForm.js";
import { OtpForm } from "../components/OtpForm.js";
import { debugValidation, FormValidationError } from "../components/ValidationMessages.js";
import { onPortal, origin, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { ActionError, PortalHttpError } from "../utils/errors.js";
import { ApplicationPage } from "./ApplicationPage.js";

const messages = {
  invalid_details: 'RTI Online rejected email verification ("Invalid Details"). The portal did not identify which field failed.',
  invalid_otp: "RTI Online rejected the email OTP.",
  expired_otp: "RTI Online says the email OTP has expired.",
  invalid_captcha: "RTI Online rejected the security code.",
};

type Rejection = keyof typeof messages;

export class VerificationPage {
  readonly email: EmailForm;
  readonly otp: OtpForm;

  private readonly context: PortalContext;
  private readonly notices;
  private lastNotice?: { reason: Rejection; url: string; submissions: number };

  constructor(context: PortalContext) {
    this.context = pageContext(context, "VerificationPage");
    const { page, activity } = this.context;
    const forms = page.locator("form");
    const email = page.locator(EmailForm.emailSelector);
    this.email = new EmailForm(forms.filter({ has: email }), activity);
    // The email form also mentions OTP and masks the mobile number as a password.
    const editableEmail = page.locator(EmailForm.emailSelector + ":visible:enabled:not([readonly])");
    this.otp = new OtpForm(forms.filter({ hasNot: editableEmail }), activity);
    // The OTP result can be plain text with no form left on the page.
    const notice = (pattern: RegExp) => named(page.getByText(pattern).filter({ visible: true }).first(), "verificationError");
    this.notices = {
      invalid_details: notice(/^invalid\s+details[.!\s]*$/i),
      invalid_otp: notice(/\b(?:(?:invalid|incorrect|wrong)\s+OTP|OTP\s+(?:(?:is|was)\s+)?(?:invalid|incorrect|wrong|does not match))\b/i),
      expired_otp: notice(/\b(?:expired\s+OTP|OTP\s+(?:(?:has|is)\s+)?expired)\b/i),
      invalid_captcha: Captcha.error(page),
    };
    // A new document can legitimately report the same error as the previous one.
    page.on("load", () => { this.lastNotice = undefined; });
  }

  static isRequestUrl(url: URL) {
    return url.origin === origin && url.pathname === "/request/request_email_check.php";
  }

  private get requestForm() {
    if (!VerificationPage.isRequestUrl(new URL(this.context.page.url()))) {
      throw new Error("Verification has moved on. Continue in the existing RTI window.");
    }
    return this.email;
  }

  emailChallenge() {
    return this.requestForm.challenge();
  }

  async requestOtp(email: string, answer: string) {
    const outcome = await this.requestForm.requestOtp(email, answer, this.otp.code);
    if (!onPortal(this.context.page)) throw new Error("Continue directly on RTI Online.");
    if (await this.otp.code.isVisible()) return "advanced";
    if (outcome === "captcha" && await this.email.restoreEmail(email)) return "rejected";
    throw new Error("RTI Online did not show a recognizable OTP form. Check the existing window before requesting another code.");
  }

  async otpChallenge() {
    const { page, activity } = this.context;
    const url = page.url();
    const { submissions } = activity;
    const challenge = await this.otp.challenge();
    if (challenge) return { ...challenge, currentOtp: async () => activity.submissions === submissions && this.isCurrentOtp(url) };
  }

  async isCurrentOtp(url: string) {
    return this.context.page.url() === url && this.otp.code.isVisible();
  }

  private async visibleNotice() {
    const { page, activity } = this.context;
    if (!onPortal(page)) return;
    for (const reason of Object.keys(this.notices) as Rejection[]) {
      if (await this.notices[reason].isVisible()) return { reason, url: page.url(), submissions: activity.submissions };
    }
  }

  async canRestart() {
    const { page, activity } = this.context;
    const rejected = this.lastNotice;
    return !!rejected && await this.notices[rejected.reason].isVisible()
      && (rejected.reason === "expired_otp" || !await this.otp.code.isVisible())
      && page.url() === rejected.url && activity.submissions === rejected.submissions;
  }

  private async rejection(reason: Rejection, manual = false) {
    const { page, activity } = this.context;
    this.lastNotice = { reason, url: page.url(), submissions: activity.submissions };
    await debugValidation(this.notices[reason]);
    const message = messages[reason];
    if (reason === "invalid_captcha") {
      if (await this.otp.captcha.hasImageAndInput() || (manual && await this.email.captcha.hasImageAndInput())) {
        return { reason, message, recovery: "retry" } as const;
      }
      return { reason, message: message + " No replacement challenge is available. Check the RTI Online window.", recovery: "check_portal" } as const;
    }
    const retry = reason !== "expired_otp" && await this.otp.code.isVisible();
    return { reason, message, recovery: retry ? "retry" : "restart_verification" } as const;
  }

  async verifyOtp(code: string, answer?: string) {
    const { page, activity } = this.context;
    const application = ApplicationPage.requestField(page);
    const { invalid_details, invalid_otp, expired_otp } = this.notices;
    const validation = invalid_details.or(invalid_otp).or(expired_otp);
    this.lastNotice = await this.visibleNotice();
    const { submissions } = activity;
    let outcome;
    try {
      outcome = await this.otp.submitCode(code, answer, application, validation);
    } catch (error) {
      // RTI Online can serve the rejection page with HTTP 500. Inspect only a
      // submitted attempt so an old notice cannot explain a failed field edit.
      if (activity.submissions !== submissions && (error instanceof PortalHttpError || error instanceof ActionError)) {
        if (onPortal(page) && await application.isVisible()) return "verified";
        const notice = await this.visibleNotice();
        if (notice) {
          if (notice.reason === this.lastNotice?.reason) return "incomplete";
          return this.rejection(notice.reason);
        }
      }
      if (error instanceof FormValidationError && activity.submissions === submissions
        && error.issues.every(({ field }) => /^(?:otp|one[- ]time (?:code|password)|captcha|security code)$/i.test(field))) return "needsInput";
      throw error;
    }
    if (onPortal(page) && await application.isVisible()) return "verified";
    if (onPortal(page) && outcome === "captcha") return this.rejection("invalid_captcha");
    if (!onPortal(page) || !await this.otp.code.isVisible()) return "unexpected";
    return "incomplete";
  }

  async checkPending() {
    const { page, activity } = this.context;
    // A manual submission in Chrome has no performAction to consume its HTTP result.
    const failure = await activity.ready().catch(error => {
      if (error instanceof PortalHttpError) return error;
      throw error;
    });
    const notice = await this.visibleNotice();
    if (notice && notice.reason !== this.lastNotice?.reason) return this.rejection(notice.reason, true);
    if (failure) throw failure;
    const errorNotice = page.locator('[role="alert"]:visible, .error:visible, .validation-error:visible').filter({ hasText: /invalid|incorrect|expired|failed/i });
    if (!notice && await named(errorNotice, "verificationError").count()) {
      await debugValidation(errorNotice);
      throw new Error("RTI Online displayed a verification error. Check the existing window before retrying.");
    }
    const verification = new Captcha(page, activity).input.or(this.otp.code);
    if (!onPortal(page) || !await named(verification, "verificationControls").count()) {
      throw new Error("The portal did not show the expected verification or application form. Check the existing RTI window.");
    }
  }
}
