import { listPublishedCompanySlugs } from "../../workers/modules/directory/directory";
import { listPublicPortfolioIds } from "../../workers/modules/profiles/public-portfolios";
import { companyPath, portfolioPath, publicSeoPaths } from "../seo";
import { cloudflareContext } from "../worker-context.server";
import type { Route } from "./+types/sitemap";

export async function loader({ context }: Route.LoaderArgs) {
  const { env } = context.get(cloudflareContext);
  const origin = new URL(env.APP_ORIGIN).origin;
  const available = 50_000 - publicSeoPaths.length;
  const companies = await listPublishedCompanySlugs(env, available);
  const portfolios = await listPublicPortfolioIds(env, available - companies.length);
  const paths = [...publicSeoPaths, ...companies.map(companyPath), ...portfolios.map(portfolioPath)];
  const entries = paths.map(path => `<url><loc>${new URL(path, origin).href.replaceAll("&", "&amp;")}</loc></url>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;

  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}
