# Addendum: dictado y STT remoto en el fork

Complementa los temas `feat/stt-unified-provider`, `feat/dictation-playback-priority`
y `fix/dictation-enter-submit` (FORK.md §8). Explica quién transcribe qué en una
instalación con escritorio, hubs y teléfonos y cómo se opera en un hub.

## 1. Proveedor compatible unificado (v1.4.319)

La configuración de Voice ofrece una sola fila OpenAI-compatible. El diálogo permite
configurar URL base, modelo, clave opcional, transcripción incremental y consulta
de salud. Ambas opciones de transporte son independientes y vienen activadas en
el preset Parakeet propio. Una configuración genérica nueva comienza con ellas
desactivadas y las configuraciones existentes conservan su comportamiento. Con
transcripción incremental se envían tramos Ogg Opus mientras se graba. Con esta
opción desactivada se envía un WAV al terminar. Con la consulta de salud activada
se verifica `/health` antes de comenzar.

Los hubs conservan la compatibilidad con `ORCA_SPEECH_MODEL=remote-parakeet-tdt-0.6b-v3`
y el archivo `~/.orca/remote-stt-endpoint.json` administrado por `orca-ctl`.
Si también hay una configuración canónica, el pin o la selección antigua siguen
usando el archivo legado y su ruta efectiva hasta que el usuario adopte
explícitamente el proveedor desde el diálogo. La adopción conserva el archivo
para rollback y no hereda claves de otros proveedores. Los clientes móviles ven
una sola fila compatible. Cada dictado conserva su destino y opciones desde el
inicio de la sesión.

Ver la [referencia del proveedor](../../docs/reference/remote-dictation-provider.md)
para migración y aceptación, y la operación del modelo fijado por host en §4.

### Reproducción y envío del dictado

En Settings > Voice > Microphone se puede mantener la reproducción, reducir
temporalmente al 50% del volumen anterior o pausar los reproductores compatibles
durante la captura del micrófono. En Linux se usa WirePlumber para volumen y MPRIS
para pausa. En macOS se usa CoreAudio nativo para reducir el volumen de la salida predeterminada; la pausa por aplicación queda pendiente. La disponibilidad de cada control depende de la plataforma y del
escritorio. La restauración ocurre al terminar la captura, incluso si hay una
transcripción pendiente, y contempla cancelaciones, errores y cambios manuales.
Ver la [referencia de reproducción](../../docs/reference/dictation-playback-priority.md).

En el dictado de terminal, Enter espera que se acepte el pegado del texto antes de
enviar el comando. Ctrl+E y Enter siguen funcionando con transcripción incremental
y normal; la aceptación comprueba el orden real de pegado y envío.

## 2. Quién transcribe: la regla

**Transcribe la máquina que tiene el micrófono, salvo el teléfono y el cliente web, que
mandan el audio al host al que están conectados.** El modelo no depende del proyecto ni
del hub donde vive la terminal.

| Dónde se dicta                                                   | Quién transcribe                | Con qué modelo                         | Adónde va el audio                                                            |
| ---------------------------------------------------------------- | ------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------- |
| App de escritorio, en un proyecto local                          | El escritorio                   | El de Settings > Voice del escritorio  | Nada sale de la máquina (local), a OpenAI o al servidor remoto del escritorio |
| App de escritorio, en una terminal o agente de **cualquier hub** | El escritorio, igual que arriba | El mismo                               | Igual que arriba. **Al hub llega texto**, como si se hubiera tipeado          |
| Teléfono emparejado con un hub                                   | Ese hub                         | El modelo del hub (o el fijado)        | Teléfono → hub → según el modelo del hub                                      |
| Teléfono emparejado con el escritorio                            | El escritorio                   | El del escritorio                      | Teléfono → escritorio → según su modelo                                       |
| Cliente web abierto contra un hub                                | Ese hub                         | El del hub (`followHostVoiceSettings`) | Navegador → hub → según su modelo                                             |

- **Escritorio** (`DictationController.tsx`): lee `voice.sttModel` de su propia
  configuración y transcribe por IPC en su propio proceso (`window.api.speech`). No hay
  modelo por proyecto ni por hub; upstream no lo tiene y el fork no lo agrega.
- **Teléfono:** la app maneja una lista de hosts (`MobileHomeHostList`) y dicta contra el
  que tiene conectado (`mobile-dictation-desktop-start.ts`). Con dos hubs, cada uno
  transcribe con el suyo: el hub A puede mandar a Parakeet y el hub B transcribir en su
  CPU.
- **Pedido de dictado:** ni el teléfono ni el web mandan modelo; solo un id de dictado. El
  host usa el suyo (`runtime-mobile-dictation-controller.ts`:
  `params.modelId || voice.sttModel`).

## 3. Un modelo por host, y quién puede cambiarlo

En upstream, cada host tiene **un solo modelo de dictado** (`voice.sttModel`) para todos
sus clientes. #39305 separó las sesiones por dispositivo, pero el modelo siguió siendo
global. Cuando un teléfono elige un modelo en su pantalla, llama a `speech.dictation.setup`
y **cambia el modelo del host para todos** (`runtime-mobile-speech-catalog.ts`
`configure()`).

En un hub eso significa que cualquier teléfono emparejado puede:

- pasar el hub a un modelo **local**: transcribe en la CPU del CT, es lento, le compite
  recursos al resto y puede obligar a bajar cientos de MB;
- pasarlo a **OpenAI**, si hay clave guardada: el audio de todos va a un tercero. Es la
  única frontera de privacidad real; el remoto es un servidor propio;
- y nada queda registrado de quién lo cambió.

El cambio afecta **solo a ese host**: no se propaga a otros hubs ni al escritorio.

## 4. `ORCA_SPEECH_MODEL`: el modelo lo fija el hub

Lo decidió Fede el 2026-11-07, entre tres opciones: libre como upstream, fijado por el hub
o un modelo por teléfono. Se descartó el modelo por teléfono: contradice #39305 y suma
código propio en un área que upstream reescribe cada semana.

- **Sin la variable** (o vacía): se usa la selección de Voice del host.
- **Con un id válido:** el host dicta siempre con ese modelo.
  - La lista de los teléfonos lo muestra como elegido.
  - Elegir otro devuelve `voice_model_pinned`.
  - Prender o apagar el dictado y cambiar el modo siguen funcionando.
  - Nunca se escribe en la configuración.
  - En `main` también se precarga ese modelo y no el de la configuración.
- **Con un id desconocido o retirado:** falla cerrado con `voice_model_pin_invalid`, sin
  volver en silencio a la configuración. La lista muestra igual el id, para que el error
  se vea.
- **Alcance por máquina:** se pone en el drop-in de systemd del hub. En una máquina con la
  variable, el dictado desde la app de escritorio también queda limitado al modelo fijado.
  La pantalla de Settings > Voice sigue mostrando el modelo de la configuración; en un hub
  headless no hay escritorio, así que no molesta. Un escritorio sin la variable no se
  entera.
- Lógica en `src/main/speech/speech-model-pin.ts`; la variable se lee en cada uso.

Operación (orca-ctl ≥ 1.6.0, `tools/pve/README-orca-ctl.md` en `orca-migration`):

```sh
orca-ctl speech                                   # release, modelo fijado, servidor y /health
orca-ctl speech remote 192.0.2.10:8000             # URL del servidor (sin reinicio)
orca-ctl speech pin remote-parakeet-tdt-0.6b-v3   # drop-in 71-speech-model.conf
orca-ctl restart                                  # el pin rige desde el reinicio
orca-ctl speech unpin                             # vuelve a upstream (con reinicio)
```

`update` y `rollback` avisan, y lo registran en el journal, si la release nueva no sabe
leer el modelo fijado. Por ejemplo, al volver a una release de upstream.

## 5. Seguridad del servidor remoto

- **El audio del preset Parakeet legado viaja sin credenciales** y, con `http://`, en claro. El servidor tiene que
  estar en una red de confianza (LAN, VPN o Tailscale) o detrás de HTTPS. La URL no admite
  usuario ni contraseña embebidos; el store los rechaza.
- Cualquiera que llegue al puerto del servidor puede transcribir con él. Restringirlo es
  cosa del servidor, no de Orca.

## 6. Histórico: adaptación a v1.4.256

Upstream incorporó un proveedor OpenAI-compatible (#40160), sesiones por dispositivo y
un motor local nuevo. La adaptación `adapt/stt-remote-endpoint-v256` conserva el modelo
`remote-parakeet-tdt-0.6b-v3` y el archivo que escribe `orca-ctl`, pero usa el cliente
de transcripción y las sesiones de upstream. Sigue cortando y enviando el audio remoto
en tramos Ogg Opus. En esa versión el proveedor genérico de upstream seguía disponible por separado.
Esa adaptación estaba basada exactamente en `v1.4.256`; para el próximo tag hay que volver
a portar el tema o actualizar su rama sobre `main`.

## 7. Límites históricos de la adaptación v1.4.256

- No hay modelo por cliente ni por proyecto: es por host (§2 y §3).
- Una app mobile nueva ocultaría el botón de borrar en la fila remota. Las instaladas lo
  muestran, y el host rechaza el borrado.
- Ningún test cubre cómo dibuja la app mobile una fila `remote`. La acción depende solo
  del estado, que sí está probado.
- La adaptación pasó `pnpm tc`, pruebas puntuales de STT, Opus, modelo fijado y catálogo
  móvil, además del gate de calidad de los archivos cambiados.
