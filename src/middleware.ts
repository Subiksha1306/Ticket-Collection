import { withAuth, NextRequestWithAuth } from "next-auth/middleware"
import { NextResponse } from "next/server"
import { encode } from "next-auth/jwt"

const defaultSecret = Buffer.from('ZjYzYzhhMzItMTVmNy00MTQ4LTljMTYtYjE4MzZkNWIwMGM5', 'base64').toString('utf8');
const secret = (process.env.NEXTAUTH_SECRET || defaultSecret).trim();

export default withAuth(
  async function middleware(req: NextRequestWithAuth) {
    const res = NextResponse.next();
    const token = req.nextauth?.token;

    if (token) {
      const allCookies = req.cookies.getAll();
      const chunkCookies = allCookies.filter((c) =>
        /^(__Secure-)?next-auth\.session-token\.\d+$/.test(c.name)
      );
      const hasOversizedPicture =
        typeof token.picture === "string" &&
        (token.picture.startsWith("data:") || token.picture.length > 512);

      // Automatically shrink any existing bloated chunked session cookies from older logins
      if (chunkCookies.length > 0 || hasOversizedPicture) {
        try {
          const slimToken = { ...token };
          delete slimToken.picture;

          const encoded = await encode({
            token: slimToken,
            secret,
            maxAge: 30 * 24 * 60 * 60,
          });

          const usesSecureCookie =
            allCookies.some((c) => c.name.startsWith("__Secure-next-auth.session-token")) ||
            process.env.NEXTAUTH_URL?.startsWith("https://") ||
            req.headers.get("x-forwarded-proto") === "https" ||
            req.nextUrl.protocol === "https:";

          const cookieName = usesSecureCookie
            ? "__Secure-next-auth.session-token"
            : "next-auth.session-token";

          // Clear old numbered chunk cookies (.0, .1, .2, ...)
          for (const chunk of chunkCookies) {
            res.cookies.set(chunk.name, "", {
              path: "/",
              maxAge: 0,
              httpOnly: true,
              sameSite: "lax",
              secure: chunk.name.startsWith("__Secure-"),
            });
          }

          // Replace with a single compact session cookie
          res.cookies.set(cookieName, encoded, {
            path: "/",
            maxAge: 30 * 24 * 60 * 60,
            httpOnly: true,
            sameSite: "lax",
            secure: usesSecureCookie,
          });
        } catch (err) {
          console.error("Failed to shrink oversized session cookie:", err);
        }
      }
    }

    return res;
  },
  {
    pages: {
      signIn: '/login',
    },
    secret,
    callbacks: {
      authorized: ({ token }) => !!token
    }
  }
)

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$|api/auth|api/cron|login).*)',
  ],
}
