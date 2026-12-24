import { Captcha } from "../components/Captcha.js";
import { EmailForm } from "../components/EmailForm.js";
import { OtpForm } from "../components/OtpForm.js";
import { debugValidation, FormValidationError } from "../components/ValidationMessages.js";
import { onPortal, origin, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { ActionError, PortalHttpError } from "../utils/errors.js";
import { ApplicationPage } from "./ApplicationPage.js";

const messages = {
  invalid_details: 'RTI Online rejected the email verification details ("Invalid Details").',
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
    };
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

  private async rejection(reason: Rejection) {
    const retry = reason !== "expired_otp" && await this.otp.code.isVisible();
    return { reason, message: messages[reason], retry };
  }

  private async readRejection() {
    const { page } = this.context;
    if (!onPortal(page)) return;
    const notices = { ...this.notices, invalid_captcha: Captcha.error(page) };
    for (const reason of Object.keys(notices) as Rejection[]) {
      const notice = notices[reason];
      if (await notice.isVisible()) {
        await debugValidation(notice);
        return this.rejection(reason);
      }
    }
  }

  async verifyOtp(code: string, answer?: string) {
    const { page, activity } = this.context;
    const application = ApplicationPage.requestField(page);
    const { invalid_details, invalid_otp, expired_otp } = this.notices;
    const validation = invalid_details.or(invalid_otp).or(expired_otp);
    const { submissions } = activity;
    let outcome;
    try {
      outcome = await this.otp.submitCode(code, answer, application, validation);
    } catch (error) {
      // RTI Online can serve the rejection page with HTTP 500. Inspect only a
      // submitted attempt so an old notice cannot explain a failed field edit.
      if (activity.submissions !== submissions && (error instanceof PortalHttpError || error instanceof ActionError)) {
        if (onPortal(page) && await application.isVisible()) return "verified";
        const rejection = await this.readRejection();
        if (rejection) return rejection;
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
    const rejection = await this.readRejection();
    if (rejection?.reason === "invalid_captcha" && await this.email.captcha.input.isVisible()) {
      return { ...rejection, retry: true };
    }
    if (rejection) return rejection;
    if (failure) throw failure;
    const errorNotice = page.locator('[role="alert"]:visible, .error:visible, .validation-error:visible').filter({ hasText: /invalid|incorrect|expired|failed/i });
    if (await named(errorNotice, "verificationError").count()) {
      await debugValidation(errorNotice);
      throw new Error("RTI Online displayed a verification error. Check the existing window before retrying.");
    }
    const verification = new Captcha(page, activity).input.or(this.otp.code);
    if (!onPortal(page) || !await named(verification, "verificationControls").count()) {
      throw new Error("The portal did not show the expected verification or application form. Check the existing RTI window.");
    }
  }
}
