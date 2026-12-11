# JPCam

Web app para entender carteles, menús y edificios en japonés con la cámara del teléfono. HTML, CSS y JS puros, sin Node ni build. Funciona sin conexión después de la primera carga.

## Cómo se usa

1. Apuntás al cartel dentro del recuadro y tocás el botón rojo (o elegís una foto con **Galería**).
2. Ajustás las 4 esquinas sobre el texto. Si la foto está en ángulo o en perspectiva, la app la endereza.
3. **Analizar**. Te muestra qué tipo de cartel es (comida, estación, aviso, horario, baño, lugar…), una lectura rápida renglón por renglón, el texto detectado (editable), la lectura en romaji y el significado palabra por palabra.

Si el resultado sale mal, abajo hay botones para leerlo como horizontal, como vertical, sin enderezar o recortar de nuevo. El texto detectado se puede corregir a mano y tocar **Volver a interpretar**.

## Qué hace por dentro

- **OCR**: Tesseract.js 7 con los modelos `jpn` y `jpn_vert` (LSTM, best_int), todo servido localmente desde `vendor/`.
- **Imagen**: corrección de perspectiva con las 4 esquinas (homografía), estimación automática de inclinación, inversión si el texto es claro sobre fondo oscuro, aplanado de iluminación, escala automática al tamaño de letra ideal y, si hace falta, variantes por color y binarizado adaptativo. Gana la lectura con mejor puntaje (confianza del OCR + cuánto del texto existe en el diccionario).
- **Texto vertical**: separa columnas y caracteres y los rearma como renglones horizontales, que el modelo horizontal lee mucho mejor. Si no alcanza, usa el modelo vertical.
- **Texto cortado o mal leído**: corrige confusiones típicas del OCR (一/ー, 口/ロ, 井/丼, 汗/汁…) y completa frases conocidas cortadas al principio o al final (立入禁 → 立入禁止).
- **Diccionario offline**: JMdict (~100.000 palabras con glosas en inglés), deinflexión de verbos y adjetivos, KANJIDIC2 con significados de kanji en español, y un frasario propio de ~860 entradas en español (`data/frases.js`) para carteles, estaciones, menús, horarios, baños y lugares. Se puede ampliar editando ese archivo.
- **Traducción de frase completa** (opcional, necesita conexión): usa el traductor integrado de Chrome si existe y si no MyMemory.
- **Historial** local de las últimas 40 lecturas (localStorage).

## Publicarla

Necesita **HTTPS** (la cámara y el modo offline no funcionan en `http://` salvo en `localhost`). Sirve cualquier hosting estático: Cloudflare Pages, un subdominio en tu servidor, etc. Se suben todos los archivos tal cual.

Para probar en la compu: `python3 -m http.server` dentro de la carpeta y abrir `http://localhost:8000`. Abrirla con doble clic (`file://`) no funciona.

En el teléfono: abrir la URL con conexión, esperar a que el indicador diga **Listo · funciona offline** y agregarla a la pantalla de inicio. Desde ahí funciona sin datos.

Al cambiar algo del diccionario o del OCR, subir el número de `VERSION` en `sw.js` para que los teléfonos bajen los archivos nuevos.

## Peso

Unos 20 MB en total, que se bajan una sola vez: OCR (~12 MB), modelos japoneses (~4 MB), diccionario (~4,5 MB).

## Créditos y licencias

- JMdict y KANJIDIC2 © Electronic Dictionary Research and Development Group, CC BY-SA 4.0 (datos tomados de los paquetes `@langle/ja`, `@langle/ja-en` y `kanjidic2-json`).
- Tesseract.js y tessdata: Apache 2.0.
