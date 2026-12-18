# Candidato consolidado290 para revisión y CI

La aplicación y los seis temas conservan base upstream v1.4.290,
commit5c2e28d1e17ae3f61c89ba78c667e685485e3dab. El candidato consolida
el fix de smoke46578c y el operador76cc40 sin merges, cambios runtime,
tags nuevos ni modificaciones del principal9faac/hub.2.

## Cambios y evidencia

- El sello desktop estaba presente en main y renderer con backticks96.
  Artifact15891657472 y lectura offline de ASAR lo demuestran; no se
  atribuye el cambio a una versión de minificador no comprobada. El smoke
  verifica ahora objetos literales version+repo exactos, por separado en
  main y renderer, con lectura packed/unpacked y sin ejecutar código app.
- CI47431923309 del fix46578c pasó55checks, contratos Python/provider y
  render. Su log de gate solo conserva resumen de unit tests, sin recibo
  individual del contratoASAR. No se afirma ejecución demostrada de ese
  archivo: el candidato final agrega step focal explícito con reporter
  verbose y artifact privado fork-identity-contract durante30días.
  Pipefail conserva el fallo del runner; no se permite pasar sin tests.
- El operador revisado76cc40/PR8, CI47421721751 verde, queda incorporado
  íntegramente en tooling. Su ruta push conserva barreras; dispatch requiere
  aprobación JSON emitida/revisada por Orky y SHA256 exacto de bytes, run,
  repo/workflow/path, tag/objeto/SHA/attempt/inputs y logs de cada job.
  Mantiene recibos, ZIP IDs/digests, smokes, tres assets, manifiestoSHA512,
  draft por ID, bytes remotos y lease/fence/CAS. Inspección sin --publish
  y aprobación de ambos builds antes de promoción siguen obligatorias.
- Se conserva recovery-290-dispatch.md como registro operativo histórico,
  no como dependencia de una rama suelta ni aprobación actual de un run.
  diagnose-290-stamp.md conserva hipótesis, diagnóstico y prueba concluyente.
  Capturas privadas en failure siguen separadas de staging y nunca se
  consideran artifacts promovibles por sí mismas.
- Política item11 permanece en FORK.md, AGENTS.md y CONTRIBUTING: básicos
  locales focalizados con herramientas disponibles; funcionales, gate,
  transitive checks, paquetes y smokes en CI. Antigravity sigue siendo la
  solución upstream290 validada por fixture/controlador reales en CI.

## Antes de efectos

Nuevo snapshot tooling, pins/plan/hashes y reproducción del árbol completo
se revisan con este candidato. CI del conjunto se solicita después de la
revisión de Orky; el stepASAR dará evidencia explícita de archivo y casos.
No se ejecutan funcionales ni builds locales. No se declara completo item9
ni se publica hasta revisar AppImage, latest-linux.yml, DMG ARM64, sus smokes,
identidad en ambos scopes, recibos y hashes de ambos artifacts privados.

Ledger conserva gen2failed/run47423182495/attempt1/linux_published0,
sin intención ni lease. Hub.2 y sus refs/evidencias no se reescriben; no se
reserva hub.3 ni se abre generación nueva durante esta consolidación.
