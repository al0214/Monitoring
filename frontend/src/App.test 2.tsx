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
    locale: "en", menu_order: ["dashboard", "http", "logs", "metrics", "containers", "exporters", "alerts", "projects", "settings"],
    collection_interval_seconds: 15, metric_retention_days: 30, log_retention_days: 14,
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    if (path === "/auth/me") return new Response(JSON.stringify(authenticated ? { id: 1, email: "admin@example.test", role: "admin" } : { detail: "Authentication required" }), { status: authenticated ? 200 : 401 });
    if (path === "/auth/bootstrap-status") return new Response(JSON.stringify({ required: true }));
    if (path === "/auth/bootstrap" || path === "/auth/login") {
      authenticated = true;
      return new Response(JSON.stringify({ id: 1, role: "admin" }), { status: 201 });
    }
    if (!authenticated) return new Response(JSON.stringify({ detail: "Authentication required" }), { status: 401 });
    if (path === "/settings" && method === "GET") return new Response(JSON.stringify(settings));
    if (path === "/settings" && method === "PATCH") return new Response(JSON.stringify({ ...settings, ...JSON.parse(String(init?.body)) }));
    if (path === "/dashboard/summary") return new Response(JSON.stringify({
      cpu_percent: null, memory_percent: null, network_rx_bytes_sec: null,
      total_logs: 0, error_count: 0, exporters: { online: 0, warning: 0, offline: 0, total: 0 }, recent_logs: [],
    }));
    if (path === "/exporters" || path === "/projects" || path === "/containers" || path === "/alerts" || path === "/alerts/rules" || path === "/logs") return new Response(JSON.stringify(path === "/logs" ? { items: [], total: 0, next_cursor: null } : []));
    if (path.startsWith("/metrics/series")) return new Response(JSON.stringify({ metric: url.searchParams.get("metric"), points: [] }));
    if (path.startsWith("/auth/password") && method === "PUT") return new Response(null, { status: 204 });
    if (path === "/auth/logout" && method === "POST") { authenticated = false; return new Response(null, { status: 204 }); }
    return new Response(JSON.stringify({ detail: "Not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function enterApp() {
  const fetchMock = mockApi();
  render(<App />);
  await screen.findByRole("heading", { name: "Create administrator" });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "strong-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Create administrator" }));
  await screen.findByRole("heading", { name: "System overview" });
  return fetchMock;
}

describe("Monitoring frontend API integration", () => {
  it("requires a server-backed administrator sign-in before loading the workspace", async () => {
    mockApi();
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Create administrator" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct-horse-battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Create administrator" }));
    expect(await screen.findByRole("heading", { name: "System overview" })).toBeInTheDocument();
  });

  it("loads API-backed empty states without bundled sample values", async () => {
    const fetchMock = await enterApp();
    expect(screen.getByText("No exporters found.")).toBeInTheDocument();
    expect(screen.getAllByText("No data available yet.").length).toBeGreaterThan(0);
    expect(screen.queryByText(/sample data|prototype data|not connected/i)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/v1/dashboard/summary"), expect.objectContaining({ credentials: "include" }));
    fireEvent.click(screen.getByRole("button", { name: /Containers/ }));
    expect(await screen.findByText("No containers found.")).toBeInTheDocument();
  });

  it("opens help and changes the account password through the API", async () => {
    const fetchMock = await enterApp();
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    expect(screen.getByRole("dialog", { name: "Monitoring guide" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "old-password" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "new-password-123" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "new-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save password" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/api/v1/auth/password"), expect.objectContaining({ method: "PUT" })));
  });
});
