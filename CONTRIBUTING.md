# Guía de colaboración

Puedes colaborar reportando errores, mejorando la documentación o enviando cambios de código. Para preparar tu entorno local, sigue los pasos del [README](README.md#arranque-local).

## Reportar un problema o proponer una mejora

Revisa primero los issues abiertos. Para un error, indica la página o el flujo afectado, los pasos para reproducirlo, lo que esperabas y lo que ocurrió. Para cambios de interfaz, una captura sin datos personales puede ayudar. Si propones una mejora, describe a quién le sirve y qué problema resuelve. [Issues](https://github.com/el-frontend/cuba-has-great-professionals/issues)

Si encuentras una vulnerabilidad o una posible exposición de información privada, usa el reporte privado de GitHub. Para los ejemplos y las capturas, usa datos ficticios y elimina tokens, contraseñas, CV y correos reales. [Reportar una vulnerabilidad en privado](https://github.com/el-frontend/cuba-has-great-professionals/security/advisories/new)

## Preparar un cambio

1. Crea un fork y abre una rama desde `main`. Puedes usar `git switch -c mejora/nombre-del-cambio`.
2. Busca el módulo y las pruebas del flujo afectado. Si el cambio corrige un error, incluye una prueba que lo reproduzca cuando sea posible.
3. Si cambias el esquema de D1, añade una migración en [`migrations/`](migrations/), conserva las migraciones anteriores y comprueba la actualización con `pnpm db:local`. Si cambias los bindings del Worker, actualiza los tipos con `pnpm types:worker`.
4. Si el cambio afecta a perfiles, CV o evaluaciones, comprueba qué puede ver cada rol y qué ocurre cuando se revoca el acceso. Usa el almacenamiento local y datos sintéticos.

## Ejecutar las comprobaciones

Instala Chromium para Playwright la primera vez. En Linux, si faltan dependencias del sistema, usa `pnpm exec playwright install --with-deps chromium`. Si Playwright indica que tu versión de Linux no está soportada, ejecuta las pruebas de navegador en Ubuntu 24.04, el entorno que usa CI.

```sh
pnpm exec playwright install chromium
pnpm types:worker --check
pnpm typecheck
pnpm test
CLOUDFLARE_ENV=test pnpm build
pnpm test:e2e
```

Playwright levanta su propio servidor en el puerto `4173` y prepara las cuentas y la base de datos de prueba. Para iterar sobre un solo recorrido puedes ejecutar `pnpm test:e2e tests/e2e/account.spec.ts`. [Configuración de Playwright](playwright.config.ts) · [Workflow de CI](.github/workflows/ci.yml)

## Abrir un pull request

Sube la rama a tu fork y abre un pull request hacia `main`. Explica qué cambió y por qué, enlaza el issue si existe y anota qué comprobaciones ejecutaste. Si cambias la interfaz, adjunta una captura de escritorio y otra de móvil cuando ayuden a revisar el cambio. Indica si el PR incorpora migraciones o cambios de configuración.
