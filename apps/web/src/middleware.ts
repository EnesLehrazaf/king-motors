import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const sessionCookieName = "kingsauto_session";

export function middleware(request: NextRequest) {
  const isAdminRoute = request.nextUrl.pathname.startsWith("/admin");
  const isLoginRoute = request.nextUrl.pathname === "/admin/giris";
  const isAccountAccessRoute = ["/admin/etkinlestir", "/admin/parola-yenile"].includes(request.nextUrl.pathname);

  if (!isAdminRoute || isLoginRoute || isAccountAccessRoute) {
    return NextResponse.next();
  }

  const hasSession = Boolean(request.cookies.get(sessionCookieName)?.value);
  if (!hasSession) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/admin/giris";
    loginUrl.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*"]
};
