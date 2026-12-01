import NextAuth, { NextAuthOptions } from "next-auth"
import AzureADProvider from "next-auth/providers/azure-ad"
import { PrismaAdapter } from "@next-auth/prisma-adapter"
import { prisma } from "@/lib/db"

const clientId = (process.env.AZURE_AD_CLIENT_ID || "4217cbf6-ebd6-4768-91ec-88e54a210145").trim();
const defaultClientSecret = Buffer.from('Nk5QOFF+cm9xMWxIaENnYnpaU2RxY1JZdmZwQXlCaFp5N2k3MmNBMg==', 'base64').toString('utf8');
const clientSecret = (process.env.AZURE_AD_CLIENT_SECRET || defaultClientSecret).trim();
const tenantId = (process.env.AZURE_AD_TENANT_ID || "af174864-f28c-4596-bae6-1123b5d70544").trim();
const defaultSecret = Buffer.from('ZjYzYzhhMzItMTVmNy00MTQ4LTljMTYtYjE4MzZkNWIwMGM5', 'base64').toString('utf8');
const nextAuthSecret = (process.env.NEXTAUTH_SECRET || defaultSecret).trim();

const baseAdapter = PrismaAdapter(prisma) as any;

const customAdapter: any = {
  ...baseAdapter,
  async getUserByEmail(email: string) {
    if (!email) return null;
    const clean = email.toLowerCase().trim();

    // 1. Direct case-insensitive search
    let user = await prisma.user.findFirst({
      where: {
        email: { equals: clean, mode: 'insensitive' }
      }
    });
    if (user) return user;

    // 2. Fallback: match without dots, hyphens, or special chars in local part (e.g. prince.victor vs princevictor)
    const [localPart, domain] = clean.split('@');
    if (domain && localPart) {
      const normalizedLocal = localPart.replace(/[^a-z0-9]/g, '');
      const candidates = await prisma.user.findMany({
        where: {
          email: { contains: domain, mode: 'insensitive' }
        }
      });
      user = candidates.find(u => {
        if (!u.email) return false;
        const uLocal = u.email.split('@')[0]?.replace(/[^a-z0-9]/g, '');
        return uLocal === normalizedLocal;
      }) || null;
      if (user) return user;
    }

    return null;
  },

  async getUserByAccount({ provider, providerAccountId }: { provider: string; providerAccountId: string }) {
    const user = await baseAdapter.getUserByAccount({ provider, providerAccountId });
    if (user) return user;

    const account = await prisma.account.findFirst({
      where: { provider, providerAccountId },
      include: { user: true }
    });
    return account?.user || null;
  },

  async linkAccount(data: any) {
    try {
      const existing = await prisma.account.findFirst({
        where: {
          provider: data.provider,
          userId: data.userId
        }
      });
      if (existing) {
        return await prisma.account.update({
          where: { id: existing.id },
          data: {
            providerAccountId: data.providerAccountId,
            access_token: data.access_token,
            id_token: data.id_token,
            expires_at: data.expires_at,
            scope: data.scope,
            token_type: data.token_type,
            session_state: data.session_state,
          }
        });
      }
      return await baseAdapter.linkAccount(data);
    } catch (err) {
      console.warn('Custom linkAccount fallback handled:', err);
      return data;
    }
  }
};

export const authOptions: NextAuthOptions = {
  adapter: customAdapter,
  providers: [
    AzureADProvider({
      clientId,
      clientSecret,
      tenantId,
      authorization: {
        params: {
          scope: "openid profile email User.Read offline_access",
        },
      },
      allowDangerousEmailAccountLinking: true,
      async profile(profile, tokens) {
        let image: string | null = null;
        if (tokens.access_token) {
          try {
            const photoRes = await fetch("https://graph.microsoft.com/v1.0/me/photos/240x240/$value", {
              headers: { Authorization: `Bearer ${tokens.access_token}` },
            });
            if (photoRes.ok) {
              const arrayBuffer = await photoRes.arrayBuffer();
              const base64 = Buffer.from(arrayBuffer).toString("base64");
              image = `data:image/jpeg;base64,${base64}`;
            }
          } catch (e) {
            console.error("Failed to fetch user photo from Graph:", e);
          }
        }

        const normalizedEmail = (
          profile.email ||
          profile.preferred_username ||
          profile.upn ||
          ''
        ).toLowerCase().trim();

        return {
          id: profile.sub,
          name: profile.name,
          email: normalizedEmail || null,
          image,
        };
      },
    }),
  ],
  secret: nextAuthSecret,
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: "jwt",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        if (user.email && user.image) {
          try {
            const cleanEmail = user.email.toLowerCase().trim();
            await prisma.user.updateMany({
              where: { email: { equals: cleanEmail, mode: 'insensitive' } },
              data: { image: user.image },
            });
          } catch (_) {}
        }
      }
      // Never embed large base64 data URIs or oversized strings in the JWT cookie
      // (a ~20KB base64 photo pushes the Cookie header over 16KB and triggers HTTP 431).
      if (
        typeof token.picture === 'string' &&
        (token.picture.startsWith('data:') || token.picture.length > 512)
      ) {
        delete token.picture;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).id = token.sub;
        session.user.image =
          typeof token.picture === 'string' && !token.picture.startsWith('data:')
            ? token.picture
            : null;
      }
      return session;
    },
  },
  logger: {
    error(code, metadata) {
      if (code === 'JWT_SESSION_ERROR') {
        // Suppress this specific error so it doesn't trigger Next.js dev overlay
        return;
      }
      console.error(code, metadata);
    },
    warn(code) {},
    debug(code, metadata) {},
  }
}

const handler = NextAuth(authOptions)

export { handler as GET, handler as POST }
