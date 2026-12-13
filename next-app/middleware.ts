import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Block cross-site access to the local API. Browsers always send Sec-Fetch-Site / Origin on cross-origin requests
 * (even no-cors ones), while curl and the MCP server send neither and pass.
 */
export function middleware(req: NextRequest) {
  const deny = () => NextResponse.json({ error: "Only local same-origin requests are allowed" }, { status: 403 });

  // DNS rebinding: an attacker domain resolved to 127.0.0.1 is "same-origin" to the browser, but its Host header
  // still names the attacker domain. Only serve requests addressed to a loopback host.
  const hostHeader = req.headers.get("host") ?? "";
  const hostname = hostHeader.replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(hostname)) return deny();

  // Pages (e.g. /plans) render private files server-side, so the Host check above covers every route.
  // The cross-site checks below only apply to the API, so ordinary page navigation keeps working.
  if (!req.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();

  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return deny();

  const origin = req.headers.get("origin");
  if (origin) {
    let u: URL;
    try { u = new URL(origin); } catch { return deny(); }
    if (!LOCAL_HOSTS.has(u.hostname) || u.port !== req.nextUrl.port) return deny();
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
