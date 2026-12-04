# Diagnóstico de identidad desktop290 antes de corregir

El run47423182495/attempt1 del tag inmutable v1.4.290-hub.2 falló en
Smoke check de appimage145362486063. Validation pasó; package y manifiesto
pasaron, macOS quedó omitido y no se subió staged-linux. No es un retry de
capacidad ni hay assets aprobados para promoción.

Evidencia obtenida sin build local:

- Stamper escribió version1.4.290-hub.2 y repoFede654/orca en el fuente, y
  FORK_VERSION llegó con ese valor al smoke.
- Artifact privado orcad-template15889154028 del mismo run contiene en
  orcad-server.js `version:"1.4.290-hub.2",repo:"Fede654/orca"`.
  ZIP original preservado en cache externa diagnose290-orcad-template15889154028.zip.
- El smoke busca versión entre comillas simples o dobles en app.asar y
  app.asar.unpacked/out. Su fallo no demuestra por sí solo cuál de ambas
  hipótesis es cierta: ausencia en desktop o detector que no reconoce el
  payload. No hay AppImage del run fallido disponible como artifact.
- About/Settings y updater consumen shared/fork-build.ts, que parsea el
  stamp y fija versión/feed. Es necesario comprobar desktop; orcad solo
  demuestra que el fuente sellado llegó a otro bundle.

Esta ref prepara diagnóstico, no afirma una corrección demostrada. Conserva
el smoke intacto y agrega, solo en failure, lectura de entradas JS de main y
renderer por API ASAR ya usada por upstream, incluyendo archivos unpacked.
Registra por entrada presencia de versión/repo y delimitadores en códigos
de caracteres; no imprime contenido arbitrario ni secretos. Guarda ese JSON,
el fuente sellado, manifiesto y AppImage en artifact privado separado
diagnostic-fork-stamp durante7 días. No se acepta como staged-linux.

Plan para revisión: un run CI controlado con el workflow de esta ref,
checkout ref=v1.4.290-hub.2 y fork_version=1.4.290-hub.2,
validation_only=false. El tag/código de app permanecen9faac; el SHA del
workflow diagnóstico se registra por separado. No se crea hub.3, no se mueve
hub.2 y no se promueve ese run diagnóstico. Tras leer el paquete real,
preparar corrección mínima y guard significativo de versión+repo en main y
renderer, con pins/plan/reproducción del candidato nuevo y CI aprobados antes
de cualquier tag nuevo. No se omite el fallo actual ni se da por presente
identidad de desktop a partir del manifest o del bundle orcad.

Ledger gen2 quedó failed/version17/resume_state building, conservando
run47423182495/attempt1, linux_published0 e intención null; lease liberado.
Operador PR8/SHA76cc40 permanece en ref separada y no entra a esta ref ni al
build de aplicación. Tags y principal conservan el candidato publicado9faac.
