import { errors } from "playwright-core";

export class ActionError extends Error {}

export function isTimeout(error: unknown) {
  return error instanceof errors.TimeoutError || error instanceof DOMException && error.name === "TimeoutError";
}
