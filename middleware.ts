import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

export default withAuth(
  function middleware(req) {
    const token = req.nextauth.token;
    const pathname = req.nextUrl.pathname;

    // Force reset redirect: if user has mustResetPassword, only allow
    // /force-reset and /api/auth/force-reset through.
    if (
      token?.mustResetPassword &&
      pathname !== "/force-reset" &&
      !pathname.startsWith("/api/auth/force-reset")
    ) {
      return NextResponse.redirect(new URL("/force-reset", req.url));
    }

    // Signed in, but no access given yet: only /waiting. The cookie is refreshed
    // by /waiting itself; the data routes read access from the database.
    if (
      token?.id &&
      token.access === false &&
      pathname !== "/waiting" &&
      pathname !== "/force-reset"
    ) {
      return NextResponse.redirect(new URL("/waiting", req.url));
    }

    // Removed stub pages, and auth pages for logged-in users, all go home.
    if (
      pathname.startsWith("/dashboard") ||
      pathname.startsWith("/directory") ||
      pathname.startsWith("/admin") ||
      (token?.id && (pathname === "/login" || pathname === "/register"))
    ) {
      return NextResponse.redirect(new URL("/", req.url));
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token, req }) => {
        const pathname = req.nextUrl.pathname;

        // Public Routes
        if (
          pathname === "/login" ||
          pathname === "/register" ||
          pathname.startsWith("/forgot-password") ||
          pathname.startsWith("/reset-password") ||
          pathname === "/force-reset" ||
          pathname.startsWith("/api/auth")
        ) {
          return true;
        }

        // Everything else requires login
        return !!token?.id;
      },
    },
  }
);

export const config = {
  // Every page. API routes are left out because each handler answers 401 itself
  // (requireApiSession); so are Next's own files and the app icons.
  matcher: ["/((?!api/|_next/|favicon\\.ico$|icon|apple-icon|manifest).*)"],
};
