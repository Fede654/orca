# Prioridad de reproducción durante el dictado

En Settings > Voice > Microphone, **Playback during dictation** ofrece tres modos:

- Dejar la reproducción como está (predeterminado).
- Reducir temporalmente al 50% del volumen anterior de la salida predeterminada.
- Pausar los reproductores multimedia compatibles que estén reproduciendo.

La opción depende de los controles multimedia del escritorio que captura el micrófono, independientemente del modelo de transcripción. En Linux, WirePlumber controla el volumen y MPRIS sobre D-Bus controla los reproductores. En macOS, un auxiliar nativo incluido en la aplicación controla el volumen escalar de la salida predeterminada mediante CoreAudio. La pausa por reproductor se ofrece únicamente en Linux. Una salida digital, fija o sin control de volumen escalar modificable no admite atenuación. Las opciones sin soporte local aparecen como no disponibles. El cliente web y el teléfono no modifican la reproducción del hub al que envían audio.

La aplicación adquiere un permiso temporal al abrir el micrófono y lo libera cuando termina la captura, incluso si falta la respuesta de transcripción. El flujo de cancelación, los errores de inicio, las ventanas destruidas y el cierre normal liberan el mismo permiso. La restauración respeta los cambios de volumen hechos durante la captura y verifica que el dispositivo o el reproductor siga siendo el mismo. Los reproductores que ya estaban en pausa permanecen en pausa. Un reproductor sin control MPRIS o identidad de pista queda fuera del control de pausa. Los fallos de estos controles se manejan con la mejor restauración posible sin impedir el dictado.

El procesamiento de audio del micrófono de Chromium conserva cancelación de eco, reducción de ruido y ganancia automática. El modo de reproducción funciona a nivel del escritorio.

## Aceptación en integración

Ejercitar el ajuste de Voice y una captura real con salida de prueba controlada. Comprobar atenuación relativa, regreso al volumen anterior al finalizar la captura mientras la transcripción aún está pendiente, conservación de un cambio manual, pausa y reanudación de solo los reproductores previamente activos y cancelación con Escape. Verificar que la captura permanece disponible cuando no hay controles multimedia locales.

En macOS, verificar con una salida de volumen ajustable (altavoces o auriculares) que el nivel escalar se reduzca a la mitad y se restaure solo si el identificador estable del dispositivo, el control de volumen y el nivel aplicado siguen coincidiendo. Verificar que un cambio manual de volumen o dispositivo, y un cambio de silencio durante la captura, se respeten. La pausa debe aparecer deshabilitada. Comprobar también una salida fija sin atenuación disponible. El auxiliar empaquetado comprueba su arquitectura y ejecuta `--self-test` sin modificar audio durante la construcción.
