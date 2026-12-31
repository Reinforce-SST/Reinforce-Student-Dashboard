/**
 * Shared HTTP transport, timeout/AbortSignal handling, 401 token refresh, and cache export.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { appCache } from "../cache";

export { appCache };

export const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || "https://api.reinforce-sst.com/api/v1").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}


export function formatApiErrorMessage(message: string): string {
  if (!message) return "An unexpected error occurred. Please try again.";
  let cleaned = message.replace(/^\d{3}:\s*/, "").trim();
  // Strip internal field IDs in parentheses like "(custom_mvzggy2b)" or "(uid_123)"
  cleaned = cleaned.replace(/\s*\([a-zA-Z0-9_-]+\)/g, "");
  // Format "Field 'X' is required." -> "'X' is required. Please provide a value."
  cleaned = cleaned.replace(/^Field\s+('[^']+'|"[^"]+")\s+is\s+required\.?/i, "$1 is required. Please provide a value.");
  // Format "Team field 'X' is required." -> "'X' is required. Please provide a value."
  cleaned = cleaned.replace(/^Team\s+field\s+('[^']+'|"[^"]+")\s+is\s+required\.?/i, "$1 is required. Please provide a value.");
  // Format "Individual field 'X' is required for member Y." -> "'X' is required for Y."
  cleaned = cleaned.replace(/^Individual\s+field\s+('[^']+'|"[^"]+")\s+is\s+required/i, "$1 is required");
  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  return cleaned;
}

/** Nothing should hang the UI forever. Render cold starts are slow but finite. */
const TIMEOUT_MS = 20_000;

async function parseJsonOrEmpty<T>(res: Response): Promise<T> {
  if (res.status === 204 || res.status === 205) {
    return undefined as T;
  }
  if (typeof res.text === "function") {
    const text = await res.text();
    if (!text) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }
  return res.json() as Promise<T>;
}

function combineSignals(timeoutSignal: AbortSignal, callerSignal?: AbortSignal | null): { signal: AbortSignal; cleanup: () => void } {
  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup: () => {} };
  }
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([timeoutSignal, callerSignal]), cleanup: () => {} };
  }
  const merged = new AbortController();
  const onAbort = () => merged.abort();
  if (timeoutSignal.aborted || callerSignal.aborted) {
    merged.abort();
  } else {
    timeoutSignal.addEventListener("abort", onAbort, { once: true });
    callerSignal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: merged.signal,
    cleanup: () => {
      timeoutSignal.removeEventListener("abort", onAbort);
      callerSignal.removeEventListener("abort", onAbort);
    },
  };
}

async function request<T>(path: string, token?: string | null, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const callerSignal = init?.signal;
  const { signal, cleanup } = combineSignals(controller.signal, callerSignal);

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
      cache: "no-store",
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      if (callerSignal?.aborted) {
        throw err;
      }
      throw new ApiError("The club server took too long to respond. Try again.", 504);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    cleanup();
  }

  if (!res.ok) {
    // If the token expired (401), automatically force-refresh it via Firebase and retry the request once
    if (res.status === 401 && typeof window !== "undefined" && !callerSignal?.aborted) {
      try {
        const { getFirebaseAuth, isFirebaseConfigured } = await import("../firebase");
        if (isFirebaseConfigured) {
          const auth = getFirebaseAuth();
          if (auth.currentUser) {
            const freshToken = await auth.currentUser.getIdToken(true);
            if (freshToken && !callerSignal?.aborted) {
              const retryController = new AbortController();
              const retryTimer = setTimeout(() => retryController.abort(), TIMEOUT_MS);
              const retryCombined = combineSignals(retryController.signal, callerSignal);
              try {
                const retryRes = await fetch(`${BASE}${path}`, {
                  ...init,
                  headers: {
                    ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
                    Authorization: `Bearer ${freshToken}`,
                    ...init?.headers,
                  },
                  cache: "no-store",
                  signal: retryCombined.signal,
                });
                if (retryRes.ok) {
                  return parseJsonOrEmpty<T>(retryRes);
                }
                res = retryRes;
              } finally {
                clearTimeout(retryTimer);
                retryCombined.cleanup();
              }
            }
          }
        }
      } catch (retryErr) {
        if (retryErr instanceof DOMException && retryErr.name === "AbortError") {
          if (callerSignal?.aborted) throw retryErr;
          throw new ApiError("The club server took too long to respond. Try again.", 504);
        }
        // Fall through to error reporting
      }
    }

    let detail = `Request failed with status ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") {
        detail = formatApiErrorMessage(body.detail);
      } else if (Array.isArray(body?.detail)) {
        detail = formatApiErrorMessage(
          body.detail.map((d: any) => d.msg || d.detail || JSON.stringify(d)).join(". ")
        );
      }
    } catch {
      // Non-JSON error body. Keep the status-based message.
    }
    throw new ApiError(detail, res.status);
  }

  return parseJsonOrEmpty<T>(res);
}


export { TIMEOUT_MS, parseJsonOrEmpty, combineSignals, request };
