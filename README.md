# JPCam

Web app para entender carteles, menús y edificios en japonés con la cámara del teléfono. HTML, CSS y JS puros, sin Node ni build. Funciona sin conexión después de la primera carga.

## Cómo se usa

1. Apuntás al cartel y tocás el botón rojo (o elegís una foto con **Galería**). No hace falta encuadrar: la app busca el texto en toda la foto.
2. Te muestra qué tipo de cartel es (comida, estación, aviso, horario, baño, lugar…), una lectura rápida renglón por renglón, el texto detectado (editable), la lectura en romaji y el significado palabra por palabra.

Tocando un recuadro de la foto ves solo ese renglón. Si el resultado sale mal, abajo hay botones para recortar el cartel (con 4 esquinas que enderezan la perspectiva), buscar letra chica o girar la foto. El texto detectado se puede corregir a mano y tocar **Volver a interpretar**.

## Qué hace por dentro

- **OCR**: PaddleOCR PP-OCRv5 mobile (detección + reconocimiento multilingüe) corriendo con ONNX Runtime Web, todo servido localmente desde `vendor/`. La detección encuentra cada bloque de texto en la foto aunque esté inclinado; los bloques altos se leen como texto vertical. Se descartan caracteres que no existen en japonés (el modelo también sabe chino simplificado).
- **Renglones**: une ítem y precio de un menú aunque estén lejos, separa carteles distintos que están a la misma altura y asocia el romaji o el inglés que el cartel tiene debajo del japonés.
- **Texto cortado o mal leído**: corrige confusiones típicas (一/ー, 口/ロ, 井/丼, 汗/汁…) y completa frases conocidas cortadas al principio o al final (立入禁 → 立入禁止).
- **Diccionario offline**: JMdict (~100.000 palabras con glosas en inglés), deinflexión de verbos y adjetivos, KANJIDIC2 con significados de kanji en español, y un frasario propio de ~1.000 entradas en español (`data/frases.js`) para carteles, estaciones, líneas de tren, menús, horarios, baños y lugares. Se puede ampliar editando ese archivo.
- **Estaciones**: 8.850 estaciones de tren y metro de Japón con coordenadas (`data/stations.bin`). Reconoce sus nombres en los carteles aunque no estén en el diccionario.
- **Ubicación (opcional, se activa en Historial)**: con GPS, dice a qué distancia y hacia dónde queda cada estación que nombra un cartel, muestra las 3 estaciones más cercanas y guarda dónde viste cada lectura. Funciona sin internet; la ubicación no sale del teléfono.
- **Traducción de frase completa** (opcional, necesita conexión): usa el traductor integrado de Chrome si existe y si no MyMemory.
- **Historial** local de las últimas 40 lecturas (localStorage).

## Publicarla

Necesita **HTTPS** (la cámara y el modo offline no funcionan en `http://` salvo en `localhost`). Sirve cualquier hosting estático: Cloudflare Pages, un subdominio en tu servidor, etc. Se suben todos los archivos tal cual.

Para probar en la compu: `python3 -m http.server` dentro de la carpeta y abrir `http://localhost:8000`. Abrirla con doble clic (`file://`) no funciona.

En el teléfono: abrir la URL con conexión, esperar a que el indicador diga **Listo · funciona offline** y agregarla a la pantalla de inicio. Desde ahí funciona sin datos.

Al cambiar algo del diccionario o de los modelos, subir el número de `VERSION` en `sw.js` para que los teléfonos bajen los archivos nuevos.

## Peso

Unos 41 MB en total, que se bajan una sola vez: motor ONNX (~15 MB), modelos de OCR (~21 MB), diccionario y estaciones (~5 MB). Si el servidor comprime (Cloudflare lo hace), la descarga real es bastante menor.

## Créditos y licencias

- JMdict y KANJIDIC2 © Electronic Dictionary Research and Development Group, CC BY-SA 4.0 (datos tomados de los paquetes `@langle/ja`, `@langle/ja-en` y `kanjidic2-json`).
- PaddleOCR PP-OCRv5: Apache 2.0 (`vendor/ppocr/LICENSE-PaddleOCR.txt`). ONNX Runtime Web: MIT.
- Estaciones: ekidata.jp vía open-data-jp-railway-stations.
