import { Link } from "react-router";

export default function Inicio() {
  return (
    <>
      <title>ElFrontend Talento</title>
      <meta
        name="description"
        content="Directorio de empresas que contratan talento desde Cuba o patrocinan visas de trabajo."
      />

      <section className="hero" aria-labelledby="portada-titulo">
        <div className="shell hero-inner">
          <h1 id="portada-titulo">Talento cubano, nuevas oportunidades.</h1>
          <div className="hero-intro">
            <p>Encuentra empresas que contratan desde Cuba o patrocinan visas de trabajo.</p>
            <Link className="hero-link" to="/empresas">Consultar el directorio</Link>
          </div>
        </div>
      </section>

      <section className="shell project" id="proyecto" aria-labelledby="proyecto-titulo">
        <h2 id="proyecto-titulo">Participa</h2>
        <dl className="project-details">
          <div>
            <dt><Link to="/aportar">Aporta una referencia</Link></dt>
            <dd>Comparte el dato de una empresa que conozcas. Puedes hacerlo de forma anónima.</dd>
          </div>
          <div>
            <dt><Link to="/perfil">Crea tu perfil profesional</Link></dt>
            <dd>Reúne tus proyectos y tu experiencia. Tú decides qué compartes con las empresas verificadas.</dd>
          </div>
        </dl>
      </section>
    </>
  );
}
