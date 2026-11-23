import { NavLink } from "react-router";
import type { ReactNode } from "react";
import "./style.css";
export function ProfilePage({
  title,
  children,
  admin = false,
}: {
  title: string;
  children: ReactNode;
  admin?: boolean;
}) {
  return (
    <section className="shell profile-page">
      <title>{title} | ElFrontend Talento</title>
      <h1>{title}</h1>
      {!admin && (
        <nav aria-label="Mi perfil" className="profile-tabs">
          <NavLink end to="/perfil">
            Editar perfil
          </NavLink>
          <NavLink to="/perfil/vista-previa">Vista previa</NavLink>
          <NavLink to="/perfil/privacidad">Privacidad</NavLink>
          <NavLink to="/perfil/contactos">Conversaciones</NavLink>
          <NavLink to="/perfil/evaluaciones">Evaluaciones</NavLink>
        </nav>
      )}
      {children}
    </section>
  );
}
