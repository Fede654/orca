# Preparación v1.4.290: borrador, no autoriza publicación

Upstream releaseID 468864176; tag commit 5c2e28d1e17ae3f61c89ba78c667e685485e3dab. Fork repoID 1432470272. Base publicada anterior 1da19a74907b7f5a7d0ad8c3c104fe2128e08c0f.

Se conservan tooling, template parcial, perfil configurable, STT OggOpus segmentado/model pin, footnotes roundtrip e identidad/updater. Se incorpora fix 52885127f07a1463cf7e27ac039317db92fec2c6 (draft por listado autenticado e ID). Upstream separó feed fetch y latest estable: adaptación trasladada a esos módulos conservando retry, abort y protocolo daemon. No se retiraron capacidades como equivalentes sin demostración.

CI propuesto en único workflow propio: job validation con invariantes Python y gate, input validation_only para revisión sin artifacts; builds dependen del job. Permisos contents:read conservados. Workflow remoto disabled_manually, no activado. No se ejecutaron tests, typechecks ni builds locales por instrucción explícita de Fede. Setup automático falló en bun postinstall por falta de @oven/bun-linux-x64, sin suites observadas.

PENDIENTE antes de candidato aprobable: separar adaptaciones290 y publicar pins nuevos sin reescribir281; actualizar series/plan/hashes retenidos; demostrar reproducción del árbol completo por git; revisar pruebas updater ante módulos extraídos; revisar comandos CI con instalación real; registrar identidad290/lease y soltar en handoff. El plan281 presente todavía NO es válido para290. Este borrador no está listo para tag/build.

Publicación: Orky revisa candidato exacto, autoriza CI/tag y activa explícitamente workflow; después revisa AppImage/latest-linux.yml/DMG ARM64 privados y sus recibos. Mantener building hasta promoción separada, intención previa por ledger único, inspección sin --publish y evidencia durable, reconciliar draft por ID y bytes remotos antes de público. No ancestry merge, nuevos tags por capacidad ni runs duplicados.

## Item10: indicador Antigravity

Diagnóstico estático:281 devuelve antigravityAccounts vacío y no incluye recolector Antigravity ni showAntigravity en controlador;290 incorpora restauración #53523, habilitación por defecto #54408 y switcher #55247. No es equivalencia de un parche del fork ni retiro silencioso. Ruta290: antigravity-reading-fetch → antigravity-usage-fetcher → agy -p /usage → parseAntigravityUsageStdout → buckets → StatusBarUsageArea. Condiciones: CLI detectado, toggle activo del host propietario, credenciales CLI confirmadas, respuesta SUCCESS y grupos parseables. Los estados unavailable se ocultan y siguen siendo una limitación diagnóstica.

Lecturas locales seguras: toggle antigravity presente, agy1.5.24 disponible, secret-tool presente, llavero desbloqueado y credencial CLI presente (solo booleano registrado). ACP integrado registra oauth-personal; esto no prueba que haya cambiado login ni que comparta identidad con CLI. Archivo CLI ausente no implica signed-out por el llavero. Consulta de cuota sin modelo: SUCCESS, cero turnos/tokens, dos grupos de dos buckets. No se imprimieron credenciales ni porcentajes inventados; daemon.log no tiene entradas Antigravity. El retorno de porcentajes al render requiere CI/validación del app; no se afirma probado solo por compilar. Se conserva solución upstream290, sin parche especulativo extra ni cambios de cuenta.
