# fabrica-portal — instrucciones para sesiones de Claude

Repositorio público. Nada de lo que se escribe aquí es secreto, y nada secreto se escribe aquí.

## Reglas

1. **Claude no fusiona PR.** Abre el PR y para; la fusión la hace el propietario en GitHub después de probar el producto y revisar el código. Lo bloquea además `scripts/hooks/no-fusionar.sh`.
2. **No se usa la sesión de gh del equipo.** Todo acceso a GitHub va por los scripts, con el token de la fábrica guardado en el Llavero de macOS. No se ejecuta `gh auth`.
3. **Ninguna clave ni token se escribe en archivos, en la salida ni en git.** Se leen del Llavero en el momento de usarlas.
4. **`main` solo cambia por PR con la CI en verde.** No se intenta esquivar la protección ni se cambia la configuración que la aplica, salvo en un PR que el propietario revisa.
5. **Los agentes no relajan los controles que los evalúan:** ni la CI, ni la protección de `main`, ni estas reglas.
6. El nombre de la organización y del repositorio están solo en `fabrica.config.json`.
7. **El código, en inglés**: identificadores, pruebas, nombres de archivos, rutas y URL, tablas y columnas, variables de entorno y comentarios. En español: los mensajes de commit, los PR, los textos que ve el usuario del portal y los documentos. Un archivo antiguo en español se traduce entero en el PR que lo modifique.
8. **Next.js 16 ha cambiado mucho:** antes de escribir código, lee la guía correspondiente en `node_modules/next/dist/docs/` (ver `AGENTS.md`).
