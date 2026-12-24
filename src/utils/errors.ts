import { errors } from "playwright-core";

export class ActionError extends Error {}

export class PortalHttpError extends Error {
  constructor(readonly status: number) {
    super(`The portal returned HTTP ${status}. Check Chrome before continuing.`);
  }
}

export function isTimeout(error: unknown) {
  return error instanceof errors.TimeoutError || error instanceof DOMException && error.name === "TimeoutError";
}
