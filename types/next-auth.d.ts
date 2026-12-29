import NextAuth, { DefaultSession, DefaultUser } from "next-auth";
import { JWT } from "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: "USER" | "ADMIN" | "DEVELOPER";
      access?: boolean;
      mustResetPassword: boolean;
    } & DefaultSession["user"];
  }

  interface User extends DefaultUser {
    id: string;
    role: "USER" | "ADMIN" | "DEVELOPER";
    /** User.active. Without it a signed-in person sees only /waiting. */
    access?: boolean;
    mustResetPassword: boolean;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: "USER" | "ADMIN" | "DEVELOPER";
    /** User.active. Without it a signed-in person sees only /waiting. */
    access?: boolean;
    mustResetPassword: boolean;
  }
}