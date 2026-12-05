import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockApi() {
  let authenticated = false;
  const settings = {
    locale: "en",
    menu_order: ["dashboard", "http", "exporters", "metrics", "logs", "containers", "alerts", "projects", "settings"],
    collection_interval_seconds: 15, metric_retention_days: 30, log_retention_days: 14,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    if (path === "/auth/me") return new Response(JSON.stringify(authenticated ? { role: "admin" } : { detail: "Authentication required" }), { status: authenticated ? 200 : 401 });
    if (path === "/auth/bootstrap-status") return new Response(JSON.stringify({ required: !authenticated }));
    if (path === "/auth/bootstrap" || path === "/auth/login") {
      authenticated = true;
      return new Response(JSON.stringify({ id: 1, role: "admin" }), { status: path === "/auth/bootstrap" ? 201 : 200 });
    }
    if (!authenticated) return new Response(JSON.stringify({ detail: "Authentication required" }), { status: 401 });
    if (path === "/auth/logout" && method === "POST") { authenticated = false; return new Response(null, { status: 204 }); }
    if (path === "/auth/password" && method === "PUT") return new Response(null, { status: 204 });
    if (path === "/settings" && method === "GET") return new Response(JSON.stringify(settings));
    if (path === "/settings" && method === "PATCH") return new Response(JSON.stringify({ ...settings, ...JSON.parse(String(init?.body)) }));
    if (path === "/dashboard/summary") return new Response(JSON.stringify({
      cpu_percent: null, memory_percent: null, network_rx_bytes_sec: null, total_logs: 0, error_count: 0,
      exporters: { online: 0, warning: 0, offline: 0, total: 0 }, recent_logs: [],
    }));
    if (path === "/projects" || path === "/exporters" || path === "/containers" || path === "/alerts" || path === "/alerts/rules") return new Response(JSON.stringify([]));
    if (path === "/logs") return new Response(JSON.stringify({ items: [], total: 0, next_cursor: null }));
    if (path.startsWith("/metrics/series")) return new Response(JSON.stringify({ metric: url.searchParams.get("metric"), points: [] }));
    if (path.startsWith("/http-metrics/summary")) return new Response(JSON.stringify({ total_requests: 0, requests_per_second: 0, average_latency_ms: null, p95_latency_ms: null, status_codes: {} }));
    if (path.startsWith("/http-metrics/endpoints") || path.startsWith("/http-metrics/series")) return new Response(JSON.stringify([]));
    return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function login() {
  const fetchMock = mockApi();
  render(<App />);
  expect(await screen.findByRole("heading", { name: "Create administrator" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "strong-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Create administrator" }));
  expect(await screen.findByRole("heading", { name: "System overview" })).toBeInTheDocument();
  return fetchMock;
}

describe("Monitoring frontend", () => {
  it("uses password-only server bootstrap and login", async () => {
    const fetchMock = await login();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/v1/auth/bootstrap"), expect.objectContaining({
      method: "POST", body: JSON.stringify({ password: "strong-password" }),
    }));
  });

  it("keeps the copied workspace layout and shows empty API states", async () => {
    const fetchMock = await login();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "System overview" })).toBeInTheDocument();
    expect(screen.getAllByText("No data available yet.").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Projects/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Projects/ }));
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Create project/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /HTTP Metrics/ }));
    expect(await screen.findByText("Request volume")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Select project" })).toHaveValue("All projects");
    expect(screen.getByText("All HTTP endpoints")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Containers/ }));
    expect(await screen.findByRole("heading", { name: "Container Status" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/v1/containers"), expect.objectContaining({ credentials: "include" }));
  });

  it("updates account password through the backend", async () => {
    const fetchMock = await login();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "old-password" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password-123" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "new-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/v1/auth/password"), expect.objectContaining({ method: "PUT" })));
  });
});
