import { Captcha } from "../components/Captcha.js";
import { EmailForm } from "../components/EmailForm.js";
import { OtpForm } from "../components/OtpForm.js";
import { debugValidation, FormValidationError } from "../components/ValidationMessages.js";
import { onPortal, origin, type PortalContext } from "../utils/activity.js";
import { named, pageContext } from "../utils/browserLog.js";
import { ApplicationPage } from "./ApplicationPage.js";

export class VerificationPage {
  readonly email: EmailForm;
  readonly otp: OtpForm;

  private readonly context: PortalContext;

  constructor(context: PortalContext) {
    this.context = pageContext(context, "VerificationPage");
    const { page, activity } = this.context;
    const forms = page.locator("form");
    const email = page.locator(EmailForm.emailSelector);
    this.email = new EmailForm(forms.filter({ has: email }), activity);
    // The email form also mentions OTP and masks the mobile number as a password.
    const editableEmail = page.locator(EmailForm.emailSelector + ":visible:enabled:not([readonly])");
    this.otp = new OtpForm(forms.filter({ hasNot: editableEmail }), activity);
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

  async verifyOtp(code: string, answer?: string) {
    const { page } = this.context;
    const application = ApplicationPage.requestField(page);
    const outcome = await this.otp.submitCode(code, answer, application).catch(error => {
      if (error instanceof FormValidationError
        && error.issues.every(({ field }) => /^(?:otp|one[- ]time (?:code|password)|captcha|security code)$/i.test(field))) return "needsInput";
      throw error;
    });
    if (onPortal(page) && await application.isVisible()) return "verified";
    if (!onPortal(page) || !await this.otp.code.isVisible()) return "unexpected";
    if (outcome === "needsInput") return "needsInput";
    if (answer && outcome === "captcha" && await this.otp.captcha.hasImageAndInput()) return "rejected";
    return "incomplete";
  }

  async checkPending(privateLink: boolean) {
    const { page, activity } = this.context;
    const errorNotice = page.locator('[role="alert"]:visible, .error:visible, .validation-error:visible').filter({ hasText: /invalid|incorrect|expired|failed/i });
    if (await named(errorNotice, "verificationError").count() && !(privateLink && await Captcha.error(page).isVisible())) {
      await debugValidation(errorNotice);
      throw new Error("RTI Online displayed a verification error. Check the existing window before retrying.");
    }
    const verification = new Captcha(page, activity).input.or(this.otp.code);
    if (!onPortal(page) || !await named(verification, "verificationControls").count()) {
      throw new Error("The portal did not show the expected verification or application form. Check the existing RTI window.");
    }
  }
}
