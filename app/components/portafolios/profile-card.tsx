import type { MouseEventHandler, ReactNode } from "react";
import { Badge, Button, Icon } from "../ui";
import "./profile-card.css";

export function ProfileCard({
  name, initials, role, location, project, contribution, skills, cover, saved, onSave, onOpen, openAction, saveAction,
}: {
  name: string;
  initials: string;
  role: string;
  location?: string;
  project: string;
  contribution: string;
  skills: readonly string[];
  cover: ReactNode;
  saved: boolean;
  onSave?: () => void;
  saveAction?: ReactNode;
  onOpen?: MouseEventHandler<HTMLButtonElement>;
  openAction?: ReactNode;
}) {
  return (
    <article className="te-profile-card">
      {cover}
      <div className="te-profile-card-body">
        <div>
          <h3>{project}</h3>
          <p>{contribution}</p>
        </div>
        <div className="te-card-person">
          <div className="te-avatar" aria-hidden="true">{initials}</div>
          <div><strong>{name}</strong><span>{role}{location && ` · ${location}`}</span></div>
        </div>
        <div className="te-tag-row">
          {skills.map((skill) => <Badge key={skill}>{skill}</Badge>)}
        </div>
        <div className="te-card-actions">
          {openAction ?? (onOpen && <Button variant="secondary" onClick={onOpen} aria-label={`Ver perfil de ${name}`}>
            Ver perfil <Icon name="arrow" />
          </Button>)}
          {saveAction ?? (onSave && <Button variant="icon" onClick={onSave} aria-pressed={saved}
            aria-label={`Guardar a ${name}`}>
            <Icon name={saved ? "check" : "bookmark"} />
          </Button>)}
        </div>
      </div>
    </article>
  );
}
