import { clearAuthTokens } from "./data";

let refreshInFlight: Promise<boolean> | null = null;

function readCsrfToken(): string | null {
  const cookie = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("buildtrack_csrf="));
  if (!cookie) return null;
  return decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
}

async function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const csrfToken = readCsrfToken();
    const response = await fetch("/api/auth/refresh", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {})
      },
      body: JSON.stringify({})
    });
    if (response.status === 401) {
      clearAuthTokens();
      localStorage.removeItem("buildtrack-session");
      return false;
    }
    if (!response.ok) throw new Error(`Session refresh failed (${response.status}).`);
    return true;
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const baseRequest = input instanceof Request ? input.clone() : null;
  const originalHeaders = init?.headers ?? baseRequest?.headers;
  const fetchWithSession = () => {
    const headers = new Headers(originalHeaders);
    const method = (init?.method ?? baseRequest?.method ?? "GET").toUpperCase();
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      const csrfToken = readCsrfToken();
      if (csrfToken) headers.set("X-CSRF-Token", csrfToken);
    }
    const requestInit = { ...init, headers, credentials: "include" as RequestCredentials };
    return baseRequest
      ? fetch(new Request(baseRequest.clone(), requestInit))
      : fetch(input, requestInit);
  };
  const url = new URL(baseRequest?.url ?? input.toString(), window.location.href);
  const isAuthEndpoint = url.pathname.startsWith("/api/auth/");
  const response = await fetchWithSession();
  if (response.status !== 401 || isAuthEndpoint) return response;
  const renewed = await refreshAccessToken();
  return renewed ? fetchWithSession() : response;
}

export function connectWorkspaceEvents(
  onMessage: (data: string) => void,
  onError: (error: unknown) => void
): AbortController {
  const controller = new AbortController();
  const reconnectDelay = () => new Promise<void>((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      controller.signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const timer = window.setTimeout(() => {
      controller.signal.removeEventListener("abort", onAbort);
      resolve();
    }, 1500);
    controller.signal.addEventListener("abort", onAbort, { once: true });
  });

  const connect = async () => {
    while (!controller.signal.aborted) {
      try {
        const response = await apiFetch("/api/events", {
          headers: { Accept: "text/event-stream" },
          signal: controller.signal
        });
        if (!response.ok) throw new Error(`Real-time workspace connection failed (${response.status}).`);
        if (!response.body) throw new Error("Real-time workspace response has no stream body.");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const data = frame.split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).replace(/^ /, ""))
              .join("\n");
            if (data) onMessage(data);
            boundary = buffer.indexOf("\n\n");
          }
        }
        if (!controller.signal.aborted) throw new Error("Real-time workspace connection ended.");
      } catch (error) {
        if (controller.signal.aborted) return;
        onError(error);
        await reconnectDelay();
      }
    }
  };
  void connect();
  return controller;
}
