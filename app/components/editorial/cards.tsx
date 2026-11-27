import { Link } from "react-router";
import { Badge, Icon } from "../ui";
import { Glyph, type GlyphName } from "./navigation";

type Shortcut = { to: string; label: string; description: string; icon: GlyphName };
type Status = { status?: string; tone?: "success" | "muted" | "neutral" };

export function EditorialShortcut({ to, label, description, icon, status, tone }: Shortcut & Status) {
  return <Link className="editorial-shortcut" to={to}>
    <span className="editorial-card-top"><span className="editorial-glyph"><Glyph name={icon} /></span><Icon name="arrow" /></span>
    <strong>{label}</strong>
    <small>{description}</small>
    {status && <Badge tone={tone}>{status}</Badge>}
  </Link>;
}

const formatCount = new Intl.NumberFormat("es");

export function EditorialMetric({ count, to, label, description, icon }: Shortcut & { count: number }) {
  return <Link className="editorial-metric" to={to}>
    <span className="editorial-card-top"><span className="editorial-glyph"><Glyph name={icon} /></span><Icon name="arrow" /></span>
    <span className="editorial-count">{formatCount.format(count)}</span>
    <strong>{label}</strong>
    <small>{description}</small>
  </Link>;
}

export function EditorialResult({ to, label, description, icon, status, tone, current }: Omit<Shortcut, "icon"> &
  { icon?: GlyphName; current?: boolean } & Status) {
  const initials = label.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
  return <li>
    <Link className="editorial-result" to={to} aria-current={current ? "page" : undefined}>
      <span className="editorial-avatar" aria-hidden="true">{icon ? <Glyph name={icon} /> : initials}</span>
      <span><strong>{label}</strong><small>{description}</small></span>
      {status && <Badge tone={tone}>{status}</Badge>}
      <Icon name="arrow" />
    </Link>
  </li>;
}
