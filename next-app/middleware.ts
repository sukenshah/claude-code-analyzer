import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Block cross-site access to the local API. Browsers always send Sec-Fetch-Site / Origin on cross-origin requests
 * (even no-cors ones), while curl and the MCP server send neither and pass.
 */
export function middleware(req: NextRequest) {
  const deny = () => NextResponse.json({ error: "Cross-site requests are not allowed" }, { status: 403 });

  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return deny();

  const origin = req.headers.get("origin");
  if (origin) {
    let u: URL;
    try { u = new URL(origin); } catch { return deny(); }
    const port = req.nextUrl.port;
    const sameOrigin = u.host === req.nextUrl.host;
    const loopback = LOCAL_HOSTS.has(u.hostname) && u.port === port;
    if (!sameOrigin && !loopback) return deny();
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
