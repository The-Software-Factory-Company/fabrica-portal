# fabrica-portal

Portal de proyectos de la fábrica de software: el cliente conversa con un agente analista, el propietario aprueba y los agentes construyen. Estado: MVP, esqueleto del portal (M1) y CI (M2).

Durante el MVP el portal corre en local; GitHub (protección de `main`, CI y constructor) y la API de Claude son lo único en la nube.

## Preparación (M0)

Requisitos en el Mac: `git`, `jq`, `curl`, `gh` (solo para cifrar secretos, nunca con la sesión del equipo), PostgreSQL y Podman.

El token de GitHub se guarda en el Llavero de macOS, nunca en archivos. El comando lo pide sin mostrarlo, y se repite para renovarlo:

```sh
security add-generic-password -U -a fabrica -s fabrica-github-token -w
```

No hay claves de la API de Claude en GitHub: el constructor se autenticará sin clave, por federación de identidad, solo desde `main`.

| Script | Qué hace |
|---|---|
| `scripts/m0/prepare.sh` | Deja GitHub en el estado deseado: rama principal, búsqueda y bloqueo de secretos, grafo de dependencias y alertas de Dependabot, permisos de Actions, protección de `main` con los seis checks obligatorios y secretos de Actions (hoy ninguno). Si ya está todo, no cambia nada |
| `scripts/m0/verify.sh` | Comprueba la configuración e intenta lo que GitHub debe rechazar: push directo, borrado de `main`, fusión antes de que termine la CI (C3) y, para cada check obligatorio, un PR de prueba que lo rompe (C4). Limpia sus ramas y PR de prueba |
| `scripts/m0/local.sh [--start]` | Comprueba PostgreSQL y Podman en el Mac |

Cada ejecución deja un registro con fecha en `$FABRICA_REGISTROS/M0/` (por defecto, fuera de este repositorio).

## CI (M2)

Cada PR pasa seis checks, todos obligatorios para fusionar en `main` (`.github/workflows/ci.yml`):

| Check | Qué comprueba |
|---|---|
| `ci` | La configuración, los scripts (shellcheck) y el código con Biome |
| `typecheck` | Los tipos con TypeScript 7 |
| `build` | La compilación de producción |
| `test` | Las pruebas de Vitest y las de acceso por HTTP, contra un PostgreSQL 18 temporal |
| `secrets` | Que los commits nuevos no contengan secretos (Gitleaks 8.30.1, con su suma SHA-256 fijada) |
| `dependencies` | Que el PR no añada dependencias con vulnerabilidades conocidas ni con licencias fuera de la lista (`.github/dependency-review-config.yml`) |

Las acciones de terceros van fijadas por SHA.

## El portal (M1)

Next.js 16 con TypeScript 7, sobre PostgreSQL 18 local, con Kysely y `pg`. Biome revisa el código y Vitest lo prueba. Solo entra el propietario, con correo y contraseña. La contraseña se guarda como hash Argon2id, y las sesiones viven en PostgreSQL.

Requisitos: Node 24.7 o posterior y PostgreSQL 18 de Homebrew.

```sh
npm install
npm run db:setup                     # PostgreSQL: servicio, rol, bases de datos y contraseña en el Llavero
npm run db:migrate                   # aplica las migraciones a la base de datos de desarrollo
npm run owner:create -- <correo>     # crea tu cuenta; pide la contraseña sin mostrarla
npm run dev                          # http://localhost:3000
```

La contraseña de PostgreSQL no está en ningún archivo. `scripts/db/with-env.sh` la lee del Llavero (servicio `fabrica-portal-db`) y la pasa solo al proceso que la necesita.

| Comando | Qué hace |
|---|---|
| `npm run db:setup` | Deja PostgreSQL como debe estar (ADR-054, ADR-055): servicio al iniciar sesión, rol `fabrica_portal` sin superusuario, bases `fabrica_portal` y `fabrica_portal_test`, y contraseña obligatoria por TCP. Si ya está todo, no cambia nada. Deja un registro en `$FABRICA_REGISTROS/M1/` |
| `npm run typecheck` | Comprueba los tipos con TypeScript 7 |
| `npm run lint` | Revisa el código con Biome |
| `npm test` | Pruebas de la lógica y de la base de datos, contra `fabrica_portal_test` |
| `npm run test:http` | Compila el portal y prueba el acceso y los formularios por HTTP |

El código está en inglés. Los documentos, los mensajes de commit, los PR y los textos del portal están en español (ADR-050).
