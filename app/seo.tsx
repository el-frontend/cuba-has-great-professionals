import { useRouteLoaderData } from "react-router";
import type { loader } from "./root";

export const publicSeoPaths = ["/", "/portafolios", "/empresas", "/aportar"];

export function companyPath(slug: string) {
  return `/empresas/${encodeURIComponent(slug)}`;
}

export function portfolioPath(id: string) {
  return `/portafolios/${encodeURIComponent(id)}`;
}

export function PageSeo({ title, description, path, noindex = false }: {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
}) {
  const { origin } = useRouteLoaderData<typeof loader>("root")!;
  const url = new URL(path, origin).href;

  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      {noindex ? <meta name="robots" content="noindex" /> : <>
        <link rel="canonical" href={url} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Talento Cubano" />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={url} />
        <meta property="og:image" content={new URL("/icons/app-512.png", origin).href} />
        <meta property="og:image:alt" content="Logo de Talento Cubano" />
        <meta name="twitter:card" content="summary" />
      </>}
    </>
  );
}
