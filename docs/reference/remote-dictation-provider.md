# Proveedor de dictado remoto del fork

La configuración de Voice usa una sola opción `OpenAI-compatible`. La URL base, el modelo, la API key opcional y dos opciones de transporte se guardan juntos en el almacenamiento de credenciales de upstream.

- **Incremental transcription:** usa el segmentador de dictado y envía Ogg Opus durante la grabación. Requiere que el servidor acepte ese formato. Con la opción desactivada, se envía el WAV completo al terminar.
- **Check server health:** consulta `/health` antes de cada dictado. Se puede activar independientemente del envío incremental.
- Una configuración nueva del preset Parakeet activa ambas opciones. Cambiar la URL o el modelo antes de guardar desactiva los valores predeterminados del preset. Cada proveedor puede elegir las opciones explícitamente, y las configuraciones guardadas conservan su comportamiento anterior.

## Configuraciones existentes

Una instalación que seleccionó `remote-parakeet-tdt-0.6b-v3` sigue usando la URL de `~/.orca/remote-stt-endpoint.json`, el modelo remoto Parakeet, el envío incremental y `/health`. En Voice se representa con la misma fila OpenAI-compatible. Guardar desde el diálogo unificado adopta la configuración en el almacenamiento canónico y selecciona `openai-compatible`. Si también existe otro proveedor guardado, la sustitución requiere confirmación explícita. Una clave guardada para ese otro proveedor jamás se hereda al adoptar Parakeet.

Los hubs que usan `orca-ctl speech remote` y `ORCA_SPEECH_MODEL=remote-parakeet-tdt-0.6b-v3` conservan su contrato. El pin sigue apuntando al archivo administrado por el hub, aunque haya otra configuración OpenAI-compatible guardada. El teléfono recibe una sola fila compatible con el modelo efectivo. El archivo legado se conserva para los hubs existentes y para rollback.

Cada sesión OpenAI-compatible fija su destino y las opciones al comenzar. Los cambios de configuración rigen para el próximo dictado.

## Aceptación en integración

- Desktop, Voice: seleccionar el proveedor, guardar y probar el preset, comprobar que una URL genérica empieza con las opciones desactivadas y probar su activación explícita. Comprobar la eliminación de la configuración canónica.
- Con ambas configuraciones guardadas, seleccionar la antigua, verificar el destino efectivo, adoptar explícitamente y comprobar que la clave ajena no se envía.
- Dictado de terminal: verificar al menos un upload Ogg Opus antes de terminar en modalidad incremental y un WAV al terminar en modalidad normal. Validar `/health` cuando está activado y conservar las pruebas de Ctrl+E y Enter.
- Hub y mobile: verificar el pin legado y el archivo administrado por `orca-ctl`; los clientes ven una sola fila y el pin controla el destino.
