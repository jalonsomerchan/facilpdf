<script lang="ts">
  import { onDestroy } from 'svelte';
  import { ImagePlus, Settings, Wrench } from '@lucide/svelte';
  import PdfResultModal from './PdfResultModal.svelte';
  export let lang: 'es' | 'en' = 'es';
  export let settings: { title: string; author: string; subject: string; keywords: string; flatten: boolean; compress: string };
  export let resultBytes: Uint8Array | null = null;
  export let onImages: (files: File[]) => Promise<void>;
  export let onChange: () => void;
  export let onProcessed: (bytes: Uint8Array) => void;
  let pageSize = 'a4';
  let orientation = 'portrait';
  let signature: File | null = null;
  let signaturePage = 1;
  let signatureX = 50;
  let signatureY = 15;
  let signatureWidth = 25;
  let signatureCanvas: HTMLCanvasElement;
  let drawing = false;
  let drawn = false;
  let resultUrl = '';
  let resultName = '';
  let resultText = '';
  let error = '';
  let busy = false;
  let imageFormat = 'png';
  let scale = 1.5;
  let quality = 0.85;
  let pdfUrl = '';
  let previewOpen = false;
  const es = () => lang === 'es';
  function cleanup() { if (resultUrl) URL.revokeObjectURL(resultUrl); resultUrl = ''; if (pdfUrl) URL.revokeObjectURL(pdfUrl); pdfUrl = ''; }
  onDestroy(cleanup);
  function changed() { onChange(); }
  async function images(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files?.length) await onImages(Array.from(input.files));
    input.value = '';
  }
  function signatureInput(event: Event) { signature = (event.currentTarget as HTMLInputElement).files?.[0] ?? null; drawn = false; }
  function point(event: PointerEvent) { const rect = signatureCanvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * signatureCanvas.width / rect.width, y: (event.clientY - rect.top) * signatureCanvas.height / rect.height }; }
  function start(event: PointerEvent) { drawing = true; drawn = true; signature = null; signatureCanvas.setPointerCapture(event.pointerId); const p = point(event); const ctx = signatureCanvas.getContext('2d'); if (ctx) { ctx.strokeStyle = '#111827'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(p.x, p.y); } }
  function move(event: PointerEvent) { if (!drawing) return; const p = point(event); const ctx = signatureCanvas.getContext('2d'); ctx?.lineTo(p.x, p.y); ctx?.stroke(); }
  function clearSignature() { signatureCanvas?.getContext('2d')?.clearRect(0, 0, signatureCanvas.width, signatureCanvas.height); drawn = false; signature = null; }
  async function run(action: 'resize' | 'sign' | 'text' | 'images') {
    if (!resultBytes) return;
    busy = true; error = ''; resultText = ''; cleanup();
    try {
      const bytes = resultBytes.slice();
      if (action === 'resize') {
        const { resizePdfInBrowser } = await import('../lib/pdf/resizePdf');
        const resized = await resizePdfInBrowser({ file: new File([bytes.buffer], 'editor.pdf', { type: 'application/pdf' }), pageSize: pageSize as 'a3' | 'a4' | 'a5' | 'letter' | 'legal', orientation: orientation as 'portrait' | 'landscape' });
        const out = new Uint8Array(resized.bytes); onProcessed(out);
        pdfUrl = URL.createObjectURL(new Blob([out.slice().buffer], { type: 'application/pdf' })); previewOpen = true;
      } else if (action === 'sign') {
        const { PDFDocument } = await import('pdf-lib');
        const pdf = await PDFDocument.load(bytes);
        if ((!signature && !drawn) || signaturePage < 1 || signaturePage > pdf.getPageCount()) throw new Error(es() ? 'Añade una firma y elige una página válida.' : 'Add a signature and choose a valid page.');
        let blob: Blob | null = signature;
        if (drawn) blob = await new Promise<Blob | null>((resolve) => signatureCanvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Invalid signature');
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Canvas unavailable'); ctx.drawImage(bitmap, 0, 0); bitmap.close();
        const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png')); if (!png) throw new Error('Invalid signature');
        const image = await pdf.embedPng(await png.arrayBuffer()); const page = pdf.getPage(signaturePage - 1);
        const w = page.getWidth() * Math.max(1, Math.min(100, signatureWidth)) / 100; const h = w * image.height / image.width;
        page.drawImage(image, { x: page.getWidth() * Math.max(0, Math.min(100, signatureX)) / 100, y: page.getHeight() * Math.max(0, Math.min(100, signatureY)) / 100, width: w, height: h });
        const out = new Uint8Array(await pdf.save()); onProcessed(out); pdfUrl = URL.createObjectURL(new Blob([out.slice().buffer], { type: 'application/pdf' })); previewOpen = true;
      } else {
        const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/build/pdf.mjs'), import('pdfjs-dist/build/pdf.worker.mjs?url')]);
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const pdf = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
        try {
          if (action === 'text') {
            const parts: string[] = [];
            for (let n = 1; n <= pdf.numPages; n++) { const page = await pdf.getPage(n); const content = await page.getTextContent(); parts.push(content.items.map((item) => 'str' in item ? item.str : '').join(' ')); page.cleanup(); }
            resultText = parts.join('\n\n');
            if (!resultText.trim()) resultText = es() ? 'No se encontró texto seleccionable. Esta herramienta no realiza OCR.' : 'No selectable text found. OCR is not performed.';
            resultName = 'texto.txt'; resultUrl = URL.createObjectURL(new Blob([resultText], { type: 'text/plain;charset=utf-8' }));
          } else {
            const { default: JSZip } = await import('jszip'); const zip = new JSZip(); let onlyBlob: Blob | null = null; let onlyName = '';
            for (let n = 1; n <= pdf.numPages; n++) {
              const page = await pdf.getPage(n); const viewport = page.getViewport({ scale: Number(scale) }); const canvas = document.createElement('canvas'); canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
              const context = canvas.getContext('2d', { alpha: false }); if (!context) throw new Error('Canvas unavailable');
              await page.render({ canvas, canvasContext: context, viewport }).promise;
              const mime = imageFormat === 'jpg' ? 'image/jpeg' : `image/${imageFormat}`;
              const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, Number(quality))); if (!blob) throw new Error('Image export failed');
              const name = `pagina-${n}.${imageFormat}`; zip.file(name, blob); onlyBlob = blob; onlyName = name; page.cleanup();
            }
            const blob = pdf.numPages === 1 && onlyBlob ? onlyBlob : await zip.generateAsync({ type: 'blob' }); resultName = pdf.numPages === 1 ? onlyName : 'paginas.zip'; resultUrl = URL.createObjectURL(blob);
          }
        } finally { await pdf.destroy(); }
      }
    } catch (e) { error = e instanceof Error ? e.message : (es() ? 'No se pudo completar la operación.' : 'Could not complete the operation.'); }
    finally { busy = false; }
  }
</script>

<details class="extras">
  <summary><ImagePlus size={16} aria-hidden="true" />{es() ? 'Añadir imágenes o fotos' : 'Add images or photos'}</summary>
  <label>{es() ? 'Seleccionar imágenes o usar la cámara' : 'Choose images or use the camera'}<input type="file" accept="image/*" multiple on:change={images} /></label>
</details>
<details class="extras">
  <summary><Settings size={16} aria-hidden="true" />{es() ? 'Propiedades y opciones avanzadas' : 'Properties and advanced options'}</summary>
  <label>{es() ? 'Título' : 'Title'}<input bind:value={settings.title} on:input={changed} /></label>
  <label>{es() ? 'Autor' : 'Author'}<input bind:value={settings.author} on:input={changed} /></label>
  <label>{es() ? 'Asunto' : 'Subject'}<input bind:value={settings.subject} on:input={changed} /></label>
  <label>{es() ? 'Palabras clave, separadas por comas' : 'Keywords, separated by commas'}<input bind:value={settings.keywords} on:input={changed} /></label>
  <label><input type="checkbox" bind:checked={settings.flatten} on:change={changed} /> {es() ? 'Aplanar formularios AcroForm antes de copiar las páginas' : 'Flatten AcroForm fields before copying pages'}</label>
  <p>{es() ? 'Los formularios XFA no son compatibles. Revisa los campos en la vista previa.' : 'XFA forms are unsupported. Check fields in the preview.'}</p>
  <label>{es() ? 'Compresión' : 'Compression'}<select bind:value={settings.compress} on:change={changed}><option value="none">{es() ? 'Sin compresión adicional' : 'No additional compression'}</option><option value="soft">{es() ? 'Suave' : 'Soft'}</option><option value="recommended">{es() ? 'Recomendada' : 'Recommended'}</option><option value="maximum">{es() ? 'Máxima' : 'Maximum'}</option></select></label>
  <p>{es() ? 'La compresión convierte las páginas en imágenes: se pierden el texto seleccionable, enlaces y campos, y puede disminuir la calidad.' : 'Compression converts pages to images: selectable text, links and fields are lost and quality can decrease.'}</p>
</details>
<details class="extras">
  <summary><Wrench size={16} aria-hidden="true" />{es() ? 'Más acciones sobre el resultado' : 'More actions on the result'}</summary>
  <p>{es() ? 'Genera primero el PDF con las páginas y cambios elegidos. Estas acciones utilizan ese resultado.' : 'First generate the PDF with your chosen pages and changes. These actions use that result.'}</p>
  <label>{es() ? 'Tamaño de página' : 'Page size'}<select bind:value={pageSize}><option value="a3">A3</option><option value="a4">A4</option><option value="a5">A5</option><option value="letter">Letter</option><option value="legal">Legal</option></select></label>
  <label>{es() ? 'Orientación' : 'Orientation'}<select bind:value={orientation}><option value="portrait">{es() ? 'Vertical' : 'Portrait'}</option><option value="landscape">{es() ? 'Horizontal' : 'Landscape'}</option></select></label>
  <button type="button" disabled={!resultBytes || busy} on:click={() => run('resize')}>{es() ? 'Cambiar tamaño del resultado' : 'Resize result'}</button>
  <p>{es() ? 'El cambio de tamaño crea páginas nuevas; revisa la orientación y los elementos interactivos.' : 'Resizing creates new pages; check orientation and interactive elements.'}</p>
  <label>{es() ? 'Imagen de firma' : 'Signature image'}<input type="file" accept="image/*" on:change={signatureInput} /></label>
  <p>{es() ? 'O dibuja tu firma:' : 'Or draw your signature:'}</p>
  <canvas bind:this={signatureCanvas} width="500" height="150" aria-label={es() ? 'Zona para dibujar la firma' : 'Signature drawing area'} on:pointerdown={start} on:pointermove={move} on:pointerup={() => drawing = false} on:pointercancel={() => drawing = false}></canvas>
  <button type="button" on:click={clearSignature}>{es() ? 'Borrar firma' : 'Clear signature'}</button>
  <label>{es() ? 'Página de la firma' : 'Signature page'}<input type="number" min="1" bind:value={signaturePage} /></label>
  <label>{es() ? 'Posición horizontal desde la izquierda (%)' : 'Horizontal position from left (%)'}<input type="number" min="0" max="100" bind:value={signatureX} /></label>
  <label>{es() ? 'Posición vertical desde abajo (%)' : 'Vertical position from bottom (%)'}<input type="number" min="0" max="100" bind:value={signatureY} /></label>
  <label>{es() ? 'Anchura de la firma (%)' : 'Signature width (%)'}<input type="number" min="1" max="100" bind:value={signatureWidth} /></label>
  <p>{es() ? 'Firma visual; no es una firma digital con certificado. Comprueba su posición en la vista previa.' : 'Visual signature, not a certificate-based digital signature. Check its position in the preview.'}</p>
  <button type="button" disabled={!resultBytes || busy} on:click={() => run('sign')}>{es() ? 'Firmar resultado' : 'Sign result'}</button>
  <button type="button" disabled={!resultBytes || busy} on:click={() => run('text')}>{es() ? 'Extraer texto' : 'Extract text'}</button>
  <p>{es() ? 'Extrae texto seleccionable; no aplica OCR.' : 'Extracts selectable text; no OCR.'}</p>
  <label>{es() ? 'Formato de imagen' : 'Image format'}<select bind:value={imageFormat}><option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WebP</option></select></label>
  <label>{es() ? 'Resolución' : 'Resolution'}<select bind:value={scale}><option value="1">1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
  <label>{es() ? 'Calidad JPG / WebP' : 'JPG / WebP quality'}<input type="range" min="0.3" max="1" step="0.05" bind:value={quality} /></label>
  <button type="button" disabled={!resultBytes || busy} on:click={() => run('images')}>{es() ? 'Exportar páginas como imágenes' : 'Export pages as images'}</button>
  {#if busy}<p role="status">{es() ? 'Procesando…' : 'Processing…'}</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if resultText}<label>{es() ? 'Texto extraído' : 'Extracted text'}<textarea readonly value={resultText} rows="6"></textarea></label>{/if}
  {#if resultUrl}<a href={resultUrl} download={resultName}>{es() ? 'Descargar resultado' : 'Download result'}</a>{/if}
</details>
<PdfResultModal open={previewOpen && Boolean(pdfUrl)} {pdfUrl} filename="facilpdf-editado.pdf" title={es() ? 'Vista previa del resultado' : 'Result preview'} description={es() ? 'Revisa el resultado antes de descargarlo.' : 'Review the result before downloading.'} downloadLabel={es() ? 'Descargar' : 'Download'} closeLabel={es() ? 'Cerrar' : 'Close'} openLabel={es() ? 'Abrir' : 'Open'} on:close={() => previewOpen = false} />
<style>
  .extras { display: grid; gap: .75rem; padding: 1rem; border: 1px solid var(--color-border, #cbd5e1); border-radius: 10px; background: var(--color-surface, white); color: var(--color-text, #0f172a); }
  summary { display: flex; align-items: center; gap: 8px; min-height: 28px; cursor: pointer; font-size: .9rem; font-weight: 500; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { flex: none; width: 7px; height: 7px; margin-left: auto; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; content: ''; transform: rotate(45deg) translateY(-2px); }
  details[open] > summary::after { transform: rotate(225deg) translate(-1px, -1px); }
  summary :global(svg) { flex: none; }
  label { display: grid; gap: .35rem; margin-block: .75rem; font-weight: 600; }
  input:not([type='checkbox']), select, textarea { box-sizing: border-box; width: 100%; min-height: 2.75rem; padding: .5rem; border: 1px solid var(--color-border-strong, #94a3b8); border-radius: .5rem; background: var(--color-surface, white); color: var(--color-text, #0f172a); font: inherit; }
  input[type='checkbox'] { width: 1.2rem; height: 1.2rem; }
  button, a { display: inline-flex; align-items: center; min-height: 2.75rem; margin: .25rem 0; padding: .6rem .8rem; border: 1px solid var(--color-border-strong, #94a3b8); border-radius: .5rem; background: var(--color-surface, white); color: var(--color-text, #0f172a); font: inherit; cursor: pointer; }
  button:disabled { opacity: .5; cursor: not-allowed; }
  canvas { display: block; width: 100%; height: auto; background: white; border: 1px dashed #64748b; touch-action: none; }
  p { font-size: .875rem; line-height: 1.5; }
  :focus-visible { outline: 3px solid var(--color-primary, #2563eb); outline-offset: 2px; }
</style>
