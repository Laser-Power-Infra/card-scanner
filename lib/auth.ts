import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import bcrypt from "bcryptjs";

import { prisma } from "@/lib/prisma";

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
  },

  pages: {
    signIn: "/login",
    error: "/login",
  },

  providers: [
    // Hidden on the login page when the client id is unset, so removing
    // GOOGLE_CLIENT_ID is the rollback switch.
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? [
          GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          }),
        ]
      : []),
    CredentialsProvider({
      name: "Credentials",

      credentials: {
        email: {
          label: "Email",
          type: "email",
        },

        password: {
          label: "Password",
          type: "password",
        },
      },

      async authorize(credentials) {
        try {
          if (!credentials?.email || !credentials?.password) {
            throw new Error("Email and password are required.");
          }

          const user = await prisma.user.findUnique({
            where: {
              email: credentials.email.toLowerCase().trim(),
            },
          });

          if (!user) {
            throw new Error("Invalid email or password.");
          }

          const validPassword = await bcrypt.compare(
            credentials.password,
            user.password
          );

          if (!validPassword) {
            throw new Error("Invalid email or password.");
          }

          // An account without access signs in too, but sees only /waiting.
          return {
            id: user.id,
            name: user.name,
            email: user.email,
            image: user.image,
            role: user.role,
            access: user.active,
            mustResetPassword: user.mustResetPassword,
          };
        } catch (error) {
          console.error("AUTH ERROR:", error);
          return null;
        }
      },
    }),
  ],

  callbacks: {
    // The verified Google email must match an existing User row; nothing is
    // auto-created. Whether that person sees anything is `access` below.
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return true;

      const email = user.email?.toLowerCase().trim();
      if (!email || (profile as { email_verified?: boolean } | undefined)?.email_verified !== true) {
        console.warn("[Auth] Google sign-in refused: unverified or missing email");
        return false;
      }

      try {
        const dbUser = await prisma.user.findUnique({
          where: { email },
          select: { active: true },
        });
        if (!dbUser) {
          console.warn("[Auth] Google sign-in refused: no user for email");
          return false;
        }
        return true;
      } catch (error) {
        console.error("[Auth] Google allowlist lookup failed:", error);
        return false;
      }
    },

    async jwt({ token, user, account }) {
      if (user && account?.provider === "google") {
        // `user.id` is Google's subject id here; bind the token to our User row.
        const dbUser = await prisma.user.findUnique({
          where: { email: user.email!.toLowerCase().trim() },
          select: { id: true },
        });
        if (dbUser) token.id = dbUser.id;
      } else if (user) {
        token.id = user.id;
        token.role = (user as any).role;
        token.access = (user as any).access;
        token.mustResetPassword = (user as any).mustResetPassword;
      }

      // The database is the source of truth for authorisation. A JWT lives for
      // 30 days, so copying the role at sign-in would keep a promoted or
      // demoted user at their old privilege until the token expired. Re-read on
      // every session resolution instead.
      if (token.id) {
        try {
          const dbUser = await prisma.user.findUnique({
            where: { id: token.id as string },
            select: { role: true, mustResetPassword: true, active: true },
          });
          // User.active is "access": anyone may sign in, but nothing is visible
          // until an admin gives access on /people (Puja, 30 Dec 2026).
          token.access = !!dbUser?.active;
          if (dbUser) {
            token.role = dbUser.role;
            token.mustResetPassword = dbUser.mustResetPassword;
          }
        } catch (error) {
          // A database blip must not log everyone out; keep the last known role.
          console.error("[Auth] Failed to refresh session role:", error);
        }
      }

      return token;
    },

    async session({ session, token }) {
      if (!token.id) return { expires: session.expires } as typeof session;

      if (session.user) {
        (session.user as any).id = token.id;
        (session.user as any).role = token.role;
        (session.user as any).access = token.access === true;
        (session.user as any).mustResetPassword = token.mustResetPassword;
      }

      return session;
    },
  },

  secret: process.env.NEXTAUTH_SECRET,
};