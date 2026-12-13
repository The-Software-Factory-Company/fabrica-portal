# fabrica-portal

Portal de proyectos de la fábrica de software: el cliente conversa con un agente analista, el propietario aprueba y los agentes construyen. Estado: MVP, en preparación (M0).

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
| `scripts/m0/preparar.sh` | Deja GitHub en el estado deseado: rama principal, búsqueda y bloqueo de secretos, permisos de Actions, protección de `main` y secretos de Actions (hoy ninguno). Si ya está todo, no cambia nada |
| `scripts/m0/comprobar.sh` | Comprueba la configuración e intenta lo que GitHub debe rechazar: push directo, borrado de `main` y fusión sin la CI en verde. Limpia sus ramas y PR de prueba |
| `scripts/m0/local.sh [--arrancar]` | Comprueba PostgreSQL y Podman en el Mac |

Cada ejecución deja un registro con fecha en `$FABRICA_REGISTROS/M0/` (por defecto, fuera de este repositorio).
