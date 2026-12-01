# ElFrontend Talento

ElFrontend Talento conecta a profesionales cubanos con empresas que buscan talento. Puedes explorar portafolios, consultar referencias de empresas que contratan en remoto desde Cuba o patrocinan visas y aportar nuevas referencias. [Visita ElFrontend Talento](https://talento.elfrontend.com/)

- **Profesionales** pueden crear un perfil, enviar su portafolio a revisión y decidir si comparten su CV con empresas verificadas. [Mi cuenta](https://talento.elfrontend.com/cuenta)
- **Empresas verificadas** pueden gestionar vacantes, buscar perfiles visibles, contactar a profesionales y solicitar evaluaciones.
- **La comunidad** puede consultar el directorio y enviar referencias de contratación para revisión. [Directorio](https://talento.elfrontend.com/empresas) · [Aportar una referencia](https://talento.elfrontend.com/aportar)

## Arranque local

Necesitas Git, Node.js 24 o posterior y pnpm 10.33.0.

```sh
git clone https://github.com/el-frontend/cuba-has-great-professionals.git
cd cuba-has-great-professionals
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars
pnpm db:local
pnpm dev
```

Abre [la aplicación local](http://127.0.0.1:5173/). La base de datos arranca vacía y las migraciones se aplican al almacenamiento local de Wrangler. Vuelve a ejecutar `pnpm db:local` si tu rama incorpora migraciones nuevas.

Las variables de ejemplo permiten usar las páginas públicas en local. Para ensayar los recorridos con sesión, las pruebas de navegador preparan cuentas de ejemplo en una base temporal. La verificación por correo y el acceso con Google en una sesión manual requieren configurar tus propios servicios de desarrollo. [Variables de ejemplo](.dev.vars.example) · [Pruebas de cuenta](tests/e2e/account.spec.ts)

## Estructura del proyecto

La interfaz usa React Router y TypeScript. Un Cloudflare Worker sirve las páginas y la API de Hono desde el mismo origen. D1 almacena los datos relacionales y R2 guarda los documentos privados.

| Ruta | Contenido |
| --- | --- |
| [`app/`](app/) | Páginas, rutas y componentes de la interfaz. |
| [`workers/`](workers/) | API, autenticación y lógica de negocio. |
| [`migrations/`](migrations/) | Migraciones SQL de D1. |
| [`tests/`](tests/) | Pruebas de Vitest y recorridos de Playwright. |
| [`docs/prd/`](docs/prd/) | Requisitos y recorridos del producto. |

## Colaborar

La guía explica cómo reportar un problema, preparar un cambio y ejecutar las comprobaciones de CI antes de abrir un pull request. [Guía de colaboración](CONTRIBUTING.md)
