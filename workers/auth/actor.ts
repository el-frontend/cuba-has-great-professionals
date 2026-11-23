import { readAuthSession } from "./auth.ts";

export type Actor = {
  userId: string;
  email: string;
};

export async function readActor(env: Env, headers: Headers): Promise<Actor | null> {
  const session = await readAuthSession(env, headers);
  const user = session?.user;

  if (!user?.emailVerified || user.status !== "active") return null;
  return { userId: user.id, email: user.email };
}

export async function isOperator(env: Env, actor: Actor): Promise<boolean> {
  const operator = await env.DB.prepare(`
    SELECT 1 FROM platform_operator
    JOIN "user" ON "user".id = platform_operator.user_id
    WHERE platform_operator.user_id = ? AND "user"."emailVerified" = 1 AND "user".status = 'active'
  `).bind(actor.userId).first();

  return operator !== null;
}
