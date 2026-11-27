import type { ReactNode } from "react";
import { PageTrail, Workspace } from "../../components/editorial/navigation";
import "./style.css";

export function ProfilePage({ title, children, admin = false, intro, actions, parent }: {
  title: string;
  children: ReactNode;
  admin?: boolean;
  intro?: string;
  actions?: ReactNode;
  parent?: { to: string; label: string };
}) {
  return <Workspace area={admin ? "admin" : "account"}>
    <section className="shell profile-page">
      <title>{`${title} | ElFrontend Talento`}</title>
      <PageTrail title={title} parent={parent} />
      <header className="editorial-heading">
        <div><h1>{title}</h1>{intro && <p>{intro}</p>}</div>
        {actions}
      </header>
      {children}
    </section>
  </Workspace>;
}
