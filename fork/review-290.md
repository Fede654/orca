# Preparación v1.4.290: borrador, no autoriza publicación

Upstream releaseID 468864176; tag commit 5c2e28d1e17ae3f61c89ba78c667e685485e3dab. Fork repoID 1432470272. Base publicada anterior 1da19a74907b7f5a7d0ad8c3c104fe2128e08c0f.

Se conservan tooling, template parcial, perfil configurable, STT OggOpus segmentado/model pin, footnotes roundtrip e identidad/updater. Se incorpora fix 52885127f07a1463cf7e27ac039317db92fec2c6 (draft por listado autenticado e ID). Upstream separó feed fetch y latest estable: adaptación trasladada a esos módulos conservando retry, abort y protocolo daemon. No se retiraron capacidades como equivalentes sin demostración.

CI propuesto en único workflow propio: job validation con invariantes Python y gate, input validation_only para revisión sin artifacts; builds dependen del job. Permisos contents:read conservados. Workflow remoto disabled_manually, no activado. No se ejecutaron tests, typechecks ni builds locales por instrucción explícita de Fede. Setup automático falló en bun postinstall por falta de @oven/bun-linux-x64, sin suites observadas.

PENDIENTE antes de candidato aprobable: separar adaptaciones290 y publicar pins nuevos sin reescribir281; actualizar series/plan/hashes retenidos; demostrar reproducción del árbol completo por git; revisar pruebas updater ante módulos extraídos; revisar comandos CI con instalación real; registrar identidad290/lease y soltar en handoff. El plan281 presente todavía NO es válido para290. Este borrador no está listo para tag/build.

Publicación: Orky revisa candidato exacto, autoriza CI/tag y activa explícitamente workflow; después revisa AppImage/latest-linux.yml/DMG ARM64 privados y sus recibos. Mantener building hasta promoción separada, intención previa por ledger único, inspección sin --publish y evidencia durable, reconciliar draft por ID y bytes remotos antes de público. No ancestry merge, nuevos tags por capacidad ni runs duplicados.
