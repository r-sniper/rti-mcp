# Coding guidelines

- No defensive coding.
- Follow SOLID principles.
- Code to interfaces. Give each class a single responsibility and keep it open for extension and closed for modification.
- When implementations share a workflow, use the Template Method pattern to define it once in a base class. Let subclasses implement only the steps that vary.
- Use composition to expose a unified interface to callers and delegate operations to child components.
- Keep it simple, silly.
- Run a small initial smoke check if useful. Leave end-to-end testing to the user and do not add test files for now.
- Open pull requests as ready for review by default. Use draft mode only when the user explicitly requests it.

## Workflow design

- Design tools around browser workflow stages. Ask for choices only when the current screen needs them.
- Let the same tool correct individual fields in place. Keep an approval only while the inputs it covers remain unchanged.
- Check the status of an uncertain submission before retrying. Clear workflow state after confirmed completion.

## Debug logging

- When `--debug` or `RTI_MCP_LOG_LEVEL=debug` is enabled, local diagnostics may include private and sensitive data needed to reproduce failures. Preserve the exact CAPTCHA PNGs, client and manual answers, and RTI email OTPs for verification debugging. Correlate tool calls, challenge IDs, fallback, submission and portal outcomes, including retries.
- Keep these values and images out of normal logs, MCP diagnostic replies, commits and shared reports. Debug logging failures must never interrupt the workflow. Document changes to sensitive debug output in `README.md`.

## Browser automation

Use the Page Object Model with composition. Follow the existing structure when adding or changing a workflow.

- Keep MCP handlers in `src/index.ts` thin. Handle protocol details there and delegate the work to `src/flows/`.
- Flows coordinate steps across pages and manage state such as the approved draft and active challenge. Use page and component methods. Keep selectors, DOM queries and browser waits out of flows.
- Put each screen in `src/pages/`. A page owns its navigation, page-specific locators and actions, and composes the components on that screen.
- Put reusable forms and widgets in `src/components/`. Scope child locators to their parent form or section. Keep selectors and interactions together so a markup change has one place to fix.
- Reuse existing components before adding new ones. For example, `EmailForm` and `OtpForm` both use `Captcha`, and `ApplicantDetails` contains `AddressForm`. Compose editable fields in forms. Use `fill()` to write and check a value and `verify()` to check it again without writing.
- Prefer Playwright's native locators and auto-waiting. Keep shared browser helpers in `src/utils/`. Use `PortalActivity.ready()` for portal loading states and `performAction()` for clicks that must reach an expected destination. Avoid fixed sleeps.
- Create each page's context with `pageContext(context, "PageName")` and pass its page, locators and activity to child components. Label controls with `named(locator, "field", "ComponentName")`. Keep operation logging in `src/utils/browserLog.ts` and extend its tracked methods when introducing a new Playwright operation.
