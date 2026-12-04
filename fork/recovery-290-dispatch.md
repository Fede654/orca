# Recuperación operativa de staging290

El tag anotado `v1.4.290-hub.2` permanece en objeto
`9fe36809d953f7e6598290ba1966401b86c97897`, commit
`9faac1ac23f0814fe339f80e5091623781e36d1f`, árbol
`55e2f0925cb5eb5065d648f8024a495842c18f80`. No se cambia aplicación,
tag, generación ni hub.N por este fallo operativo. Esta ref contiene solo
el operador, sus contratos y este informe; no se integra al candidato del build.

## Investigación

Después del push, GitHub informó `disabled_manually` a20:35:16Z y ningún
run push correspondiente. Tras habilitación manual informada por Fede, una
lectura nueva confirmó `active` a20:38:55Z, aún sin run push del tag/SHA.
No se atribuye actor ni causa: esa API no aporta auditoría de quién cambió
el estado y no se dispone de un registro remoto que lo demuestre.

Git/gh usados son `/usr/bin/git` y `/usr/bin/gh`; no hay alias push ni
core.sshCommand configurados observados. El core.hooksPath del clon principal
es `.husky/_`: su wrapper pre-push carga `h`, que sale0 al no existir
`.husky/pre-push`, antes de cargar init de usuario. Solo existe pre-commit
con lint-staged. El script operativo del push hizo una sola mutación git
atómica y GET de Actions, sin disable/enable ni PUT de políticas.
actions-guard fue invocado exclusivamente con --check; ese modo no escribe.
El guard actual comprueba políticas y otros workflows activos, pero no exige
que hub-release esté activo: su PASS posterior no prueba ese estado.
No se encontró una ruta de desactivación en los scripts ejecutados, ni
evidencia que permita atribuirla a otra sesión. Un guard más estricto queda
como mejora separada; este cambio no modifica integrador ni políticas.

## Plan pendiente de aprobación

1. Revisar y validar en CI esta ref del operador con el único hub-release,
   validation_only=true y SHA del operador exacto. Sus invariantes Python ya
   incluyen promote-release.test.py; no se crean pipelines adicionales.
2. Si no existe run push exacto del tag, Orky confirma workflow activo y
   autoriza un único dispatch de staging. Registrar intención build-start
   en el ledger existente, con lease/fence/CAS, antes del efecto.
3. Usar gh que devuelva enlace directo, workflow409894392/repo1432470272,
   --ref v1.4.290-hub.2, inputs ref=v1.4.290-hub.2,
   fork_version=1.4.290-hub.2 y validation_only=false. No usar la ref del
   operador para construir. Conservar petición y respuesta durable, sin
   repetir si el resultado es ambiguo. Reconciliar run/head/tag/attempt;
   registrar building/linux_published0 y resolver intención; soltar lease.
4. Orky revisa ambos smokes y artifacts privados. Después aprueba un archivo
   JSON exacto con schemaVersion1, approvedByOrky, repoId1432470272,
   workflowId409894392, workflowPath.github/workflows/hub-release.yml,
   eventworkflow_dispatch, runID como string, attempt real, commit/tag/objeto
   de tag anteriores e inputs exactos: ref=tag, fork_version sin v inicial,
   validation_only=false booleano. El SHA256 de esos bytes se aprueba junto
   con el archivo; nunca se regenera para silenciar discrepancias.
5. Ejecutar el operador revisado primero sin --publish, pasando
   --approved-dispatch y --approved-dispatch-sha256, bajo la misma intención
   release-promote y lease que exige el promotor. Publicar solo con revisión
   posterior de evidencia/bytes y autorización explícita; ninguna release
   se crea desde el workflow ni con la ejecución de inspección.

## Barreras del operador

Push conserva sus barreras anteriores. Cualquier otro evento se rechaza salvo
workflow_dispatch con aprobación explícita fijada por hash. Se exige runID,
attempt, workflow/path, repo, tag como head_branch, SHA y objeto anotado
exactos. La API de run no expone inputs: el archivo aprobado fija la petición
de dispatch y los logs autenticados por jobID prueban checkout y sello por
plataforma (Linux usa ref tag; macOS usa SHA fijado por Linux). Los jobs de
build exitosos prueban que validation_only no omitió paquetes bajo el workflow
inmutable revisado. Si faltan logs o campos se rechaza, sin inferir inputs de
otro run ni aceptar una rama mutable.

Se mantienen IDs/digests ZIP, jobIDs/attempts por plataforma, smokes exitosos,
recibos tag/SHA/run, tres hashes de assets, SHA512 del manifiesto y evidencia
durable. Un retry macOS puede conservar Linux del attempt anterior.
La aprobación y su hash se incluyen en la evidencia que no puede cambiar al
recuperar. Draft por ID, verificación de bytes remotos, fence/lease y promoción
separada permanecen intactos.

Los contratos nuevos prueban un dispatch aprobado con Linuxattempt1/macOS2
y rechazos sin aprobación, digest erróneo, evento/rama/path/run/objeto
distintos, validation_only=true o logs inconsistentes, antes de cualquier
mutación de release. Solo se ejecutan en CI. Localmente se permiten AST,
lint focalizado y revisión estática; no se ejecutaron contratos funcionales.
